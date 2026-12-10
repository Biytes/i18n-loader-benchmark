import { describe, it, expect } from "vitest";
import { createLocaleSession } from "../src/localeSession";

describe("createLocaleSession", () => {
  it("switches to a target locale and persists messages", async () => {
    let locale = "en_US";
    const bag: Record<string, Record<string, string>> = {};
    const session = createLocaleSession({
      getLocale: () => locale,
      setLocale: (l) => { locale = l; },
      mergeLocale: (l, msgs) => { bag[l] = { ...(bag[l] || {}), ...msgs }; },
      getLocaleMessages: (l) => bag[l],
      loader: async (l) => ({ version: 1, messages: { hello: `hi-${l}` } }),
    });
    await session.switchLocale("zh_CN");
    expect(locale).toBe("zh_CN");
    expect(bag.zh_CN.hello).toBe("hi-zh_CN");
  });
});
