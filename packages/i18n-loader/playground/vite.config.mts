import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve, dirname } from 'node:path'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { analyze } from './analyze'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = resolve(HERE, '..')

/**
 * Mock i18n 后端 —— 按 @demo/i18n-loader 的真实协议实现三个端点。
 *
 * 为什么不直接静态托管 JSON：playground 要验证的是「模块化能不能落到 i18n-loader 上」，
 * 而 loader 的 defaultRequest 走的是「查版本 → CDN → 直连兜底」三段链路。
 * 只有把这条链路真实模拟出来，D 组的 5 个运行时缺口才撞得到。
 *
 * 故障注入通过 POST /mock-api/__control 设置，供 E 组场景使用。
 */
function mockI18nBackend() {
  // 故障注入开关，被场景脚本远程改写
  const ctl = {
    delayMs: 0,          // 每个响应前的延迟，模拟慢网
    failVersion: false,  // 版本查询接口挂
    failCdn: false,      // CDN 挂（应触发 loader 回退到直连）
    fail404: [],         // 这些模块的内容请求返回 404
    bumpVersion: 0,      // 版本号偏移，改它让 loader 认为有更新
  }
  const hits = []        // 请求计数，供「并发去重」场景断言

  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const send = (res, code, body, headers = {}) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', ...headers })
    res.end(typeof body === 'string' ? body : JSON.stringify(body))
  }
  // dataset=web-portal|demo，module 为空表示整包
  const localeFile = (dataset, mod, lang) => {
    const base = resolve(HERE, 'fixtures', dataset === 'demo' ? '' : 'web-portal')
    return mod ? resolve(base, 'modules', mod, `${lang}.json`) : resolve(base, 'locales', `${lang}.json`)
  }

  return {
    name: 'mock-i18n-backend',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost')
        if (!url.pathname.startsWith('/mock-')) return next()

        // ── 控制面：设置故障注入 / 读取请求计数
        if (url.pathname === '/mock-api/__control') {
          if (req.method === 'POST') {
            let raw = ''
            for await (const c of req) raw += c
            Object.assign(ctl, JSON.parse(raw || '{}'))
            return send(res, 200, { ok: true, ctl })
          }
          return send(res, 200, { ctl, hits })
        }
        // ── 接入检测：同事把自己的 full.json（+ 可选 modules.json）POST 过来出报告
        if (url.pathname === '/mock-api/__analyze') {
          let raw = ''
          for await (const c of req) raw += c
          try {
            const { full, map, keyGroups } = JSON.parse(raw || '{}')
            if (!full || typeof full !== 'object' || !Object.keys(full).length) {
              return send(res, 400, { ok: false, message: 'full 为空：需要一份 { "a.b.c": "文案" } 形态的扁平词条表' })
            }
            return send(res, 200, analyze(full, map ?? null, keyGroups ?? null))
          } catch (e: any) {
            return send(res, 400, { ok: false, message: `解析失败：${e?.message ?? e}` })
          }
        }

        if (url.pathname === '/mock-api/__hits') {
          if (req.method === 'DELETE') { hits.length = 0; return send(res, 200, { ok: true }) }
          return send(res, 200, { hits, total: hits.length })
        }

        const dataset = url.searchParams.get('dataset') || 'web-portal'
        const lang = url.searchParams.get('language') || 'en'
        const mod = url.searchParams.get('module') || ''
        hits.push({ path: url.pathname, module: mod, lang, at: Date.now() })

        if (ctl.delayMs) await sleep(ctl.delayMs)

        // ── ① 版本查询（对应 getLatestVersionInfoUrl）
        if (url.pathname === '/mock-api/i18n/version') {
          if (ctl.failVersion) return send(res, 500, { code: 500, msg: 'mock: version service down' })
          const f = localeFile(dataset, mod, lang)
          if (!existsSync(f)) return send(res, 200, { code: 200, data: { filePath: '', version: '0', isUpdated: false } })
          // 版本号用文件大小 + 人为偏移，改 bumpVersion 即可制造「有更新」
          const version = String(readFileSync(f).length + ctl.bumpVersion)
          return send(res, 200, {
            code: 200,
            data: { filePath: `${dataset}/${mod || '_full'}/${lang}.json`, version, isUpdated: true },
          })
        }

        // ── ② CDN 取内容（对应 cdnRequestBaseUrl/${filePath}）
        if (url.pathname.startsWith('/mock-cdn/')) {
          if (ctl.failCdn) return send(res, 503, { msg: 'mock: cdn down' })
          const [, , ds, m, file] = url.pathname.split('/')
          const l = file.replace('.json', '')
          if (ctl.fail404.includes(m)) return send(res, 404, { msg: `mock: ${m} not found` })
          const f = localeFile(ds, m === '_full' ? '' : m, l)
          if (!existsSync(f)) return send(res, 404, { msg: 'not found' })
          return send(res, 200, readFileSync(f, 'utf8'))
        }

        // ── ③ 直连下载兜底（对应 downloadI18nUrl，CDN 挂时 loader 会走这条）
        if (url.pathname === '/mock-api/i18n/download') {
          if (ctl.fail404.includes(mod)) return send(res, 404, { msg: `mock: ${mod} not found` })
          const f = localeFile(dataset, mod, lang)
          if (!existsSync(f)) return send(res, 404, { msg: 'not found' })
          const buf = readFileSync(f, 'utf8')
          return send(res, 200, buf, { latestversion: String(buf.length + ctl.bumpVersion) })
        }

        return next()
      })
    },
  }
}

/**
 * 把 docs/arch/ 托管到 /arch/* —— playground 顶栏的「架构图」用 iframe 直接开这三张图。
 * 它们是自包含 HTML（零外部依赖），所以原样吐出去就行，不进 vite 的模块图。
 */
function serveArchDocs() {
  return {
    name: 'serve-arch-docs',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/arch/')) return next()
        const rel = req.url.split('?')[0].replace(/^\//, '')
        const file = resolve(PKG, 'docs', rel)
        if (!file.startsWith(resolve(PKG, 'docs')) || !existsSync(file)) return next()
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(readFileSync(file))
      })
    },
  }
}

export default defineConfig({
  root: __dirname,
  plugins: [vue(), mockI18nBackend(), serveArchDocs()],
  optimizeDeps: { include: ['vue'] },   // vue 在上级 node_modules，显式 include 避免预打包成两份
  resolve: {
    alias: {
      // 直接吃源码，与 example/ 同策略：改包源码 HMR 立刻生效，不用 build
      '@demo/i18n-loader/tools': resolve(PKG, 'src/tools/index.ts'),
      '@demo/i18n-loader/monitor': resolve(PKG, 'src/monitor.ts'),
      // naming / splitter 都是零依赖纯函数，直接指到子模块，绕开 tools/index 里的 node:fs
      '@demo/i18n-loader/naming': resolve(PKG, 'src/tools/naming.ts'),
      '@demo/i18n-loader/splitter': resolve(PKG, 'src/tools/splitter.ts'),
      '@demo/i18n-loader/lint': resolve(PKG, 'src/tools/lint.ts'),
      '@demo/i18n-loader': resolve(PKG, 'index.ts'),
    },
  },
  server: {
    port: 8890,   // 8899 被 whistle 抓包代理长期占用，改 8890
    open: '/',
    fs: { allow: [PKG, resolve(PKG, '../..')] },
  },
})
