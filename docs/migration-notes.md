# Transfer Checkout & i18n Session Migration Notes

1. Portal apps read workspace catalog entries for `@demo/i18n-loader` and `@demo/settlement-sdk`.
2. Switch RTL direction consumers from store intent language to rendered locale so layout updates atomically after message packs load.
3. Transfer submissions attach `x-idempotency-key` and server-verifiable quote signatures.
