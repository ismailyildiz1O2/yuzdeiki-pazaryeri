# Yüzde İki deneme vitrini

EmDash ve DashCommerce ile Workers + D1 + R2 üzerinde çalışan çok satıcılı deneme. Ödeme bu turda Stripe değil, kart çekmeyen **Test payment (manual)** sağlayıcısıdır.

Kurulum adımları depo kökündeki [DEPLOY.md](../../DEPLOY.md) dosyasındadır. Neyin çalıştığı, bilinçli boşluklar ve iyzico alt üye işyeri için gerekenler [DEGERLENDIRME.md](../../DEGERLENDIRME.md) dosyasındadır. İkisi de Türkçedir.

Yerel önizleme:

```sh
cp .dev.vars.example .dev.vars
# EMDASH_ENCRYPTION_KEY ve SITE_URL=http://localhost:8787
export SITE_URL=http://localhost:8787
bun run build:cf
./node_modules/.bin/wrangler dev --config dist/server/wrangler.json --port 8787
```

Tarayıcı adresi `http://localhost:8787` olmalıdır. Passkey kaydı `127.0.0.1` üzerinde başarısız olur.
