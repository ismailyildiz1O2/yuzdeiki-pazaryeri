# Yüzde İki deneme sitesini Cloudflare’e kurma

Bu depo, EmDash + DashCommerce ile çalışan çok satıcılı bir vitrindir. Çalışan site `apps/yuzdeiki` içindedir. Veri Cloudflare **D1**’de, dosyalar **R2**’dedir. Ayrıca EmDash yönetici oturumu için bir **KV** alanı gerekir; bu harici bir veritabanı değildir, Workers’ın kendi oturum deposudur.

Vitrin, ödeme ve satıcı paneli Türkçedir. Para birimi TRY’dir. Bu genel bir pazaryeridir: kitap, elektronik, giyim, market ve diğer kategoriler. KDV ürüne ve kategoriye göredir (basılı kitap %0, temel gıda %1, giyim %10, genel %20) ve KDV sayfasından değiştirilir. Fiyatlara KDV dahildir. Kargo desi bandına ve satıcı başına hesaplanır. Komisyon önce kategori oranıdır. Canlı tahsilat için ödeme sağlayıcısı **iyzico Pazaryeri**’dir. Kart çekmeyen deneme sağlayıcısı yalnızca `DASHCOMMERCE_TEST_PAYMENT=1` iken kayıt olur; üretim Wrangler dosyasında bu değişken yoktur. Ayrıntı `DEGERLENDIRME.md` içindedir.

Komutların hepsi depo kökünden değil, aksi belirtilmedikçe `apps/yuzdeiki` içinden çalışır. Paket kurulumu depo kökünden yapılır; EmDash yaması kök `package.json` içindeki `patchedDependencies` ile uygulanır.

## 0. Gerekenler

- Node.js 22 veya daha yenisi
- [Bun](https://bun.sh) 1.1 veya daha yenisi
- Cloudflare hesabı ve `wrangler login` ile açılmış oturum

```sh
cd /path/to/dashcommerce
bun install
cd apps/yuzdeiki
bunx wrangler login
```

`bun install` kökte `@dashcommerce/core` paketini derler ve kurulu `emdash@1.7.1` yamasını uygular. Yama olmadan sepet çerezi ve webhook yanıtı bozulur. Yamanın dosyası `patches/emdash@1.7.1.patch` (çekirdek pakette de `packages/core/patches/` altında kopyası vardır).

## 1. Cloudflare kaynakları

Yer tutucu kimlikler `apps/yuzdeiki/wrangler.jsonc` içindedir. Uzak hesaba deploy etmeden önce kendi kimliklerinizle değiştirin. Yerel `wrangler dev` bu yer tutucularla çalışır; Miniflare gerçek bir Cloudflare kimliği istemez.

```sh
cd apps/yuzdeiki
bunx wrangler d1 create yuzdeiki
bunx wrangler r2 bucket create yuzdeiki-media
bunx wrangler kv namespace create SESSION
```

`wrangler d1 create` çıktısındaki `database_id` değerini `wrangler.jsonc` içindeki `d1_databases[0].database_id` alanına yazın. Şu an orada `00000000-0000-4000-8000-000000000001` yazar.

`wrangler kv namespace create SESSION` çıktısındaki `id` değerini `kv_namespaces[0].id` alanına yazın. Şu an orada `00000000000000000000000000000001` yazar.

R2’nin ayrı bir kimliği yoktur. Kova adı `yuzdeiki-media` olmalıdır. Başka bir ad kullanacaksanız `r2_buckets[0].bucket_name` ile aynı adı verin.

İsterseniz kimlikleri dosyaya elle yazmak yerine derlemeden önce ortam değişkeni olarak geçirin. `bun run build:cf` bunları üretilen `dist/server/wrangler.json` dosyasına işler:

```sh
export CF_D1_DATABASE_ID="<d1 create çıktısındaki uuid>"
export CF_KV_SESSION_ID="<kv namespace create çıktısındaki id>"
```

## 2. Gizli değerler

EmDash 1.7 ödeme anahtarlarını `EMDASH_ENCRYPTION_KEY` ile şifreler. Anahtar kaybolursa kayıtlı ödeme sırları okunamaz. Eski belgelerdeki `EMDASH_AUTH_SECRET` bu sürümde yönetici oturumu için gerekmez.

```sh
cd apps/yuzdeiki
bunx emdash secrets generate
# Çıktı emdash_enc_v1_ ile başlar. Bunu aşağıdaki komuta yapıştırın.
bunx wrangler secret put EMDASH_ENCRYPTION_KEY
openssl rand -hex 32 | bunx wrangler secret put EMDASH_PREVIEW_SECRET
```

`EMDASH_PREVIEW_SECRET` boş bırakılırsa EmDash ilk ihtiyaçta veritabanında bir tane üretir. Yine de deploy öncesi vermek daha öngörülebilirdir.

iyzico pazaryeri (sandbox için `https://sandbox-api.iyzipay.com`):

```sh
bunx wrangler secret put IYZICO_API_KEY
bunx wrangler secret put IYZICO_SECRET_KEY
printf '%s' 'https://sandbox-api.iyzipay.com' | bunx wrangler secret put IYZICO_BASE_URL
```

Canlıda taban adres `https://api.iyzipay.com` olur. Aynı üç değeri DashCommerce ayarlarındaki iyzico API anahtarı ve gizli anahtarına da yazabilirsiniz; ortam değişkeni doluysa o kazanır. `DASHCOMMERCE_TEST_PAYMENT` üretimde tanımlanmaz.

Yerel `wrangler dev` için aynı değerleri `apps/yuzdeiki/.dev.vars` dosyasına yazın. Örnek iskelet `.dev.vars.example` dosyasındadır. `.dev.vars` depoya girmez.

## 3. Site adresi

Ödeme dönüş adresi ve passkey (geçiş anahtarı) kaydı, sitenin herkese açık kök adresine bağlıdır. Üretim derlemesinden önce bu adresi verin. `https://yuzdeiki.com` yalnızca yer tutucudur; kendi Workers veya özel alan adınızı yazın.

```sh
cd apps/yuzdeiki
export SITE_URL="https://<sizin-alan-adiniz>"
```

Aynı değeri `wrangler.jsonc` içindeki `vars.SITE_URL` alanına da yazın. Astro `site` ayarı derleme sırasında, EmDash’in kayıtlı site adresi ise çalışma anındaki `SITE_URL` değişkeninden okunur. İkisi aynı kök olmalıdır. Passkey kaydı `http://127.0.0.1` ile `http://localhost` adresini farklı sayar; yerelde tarayıcıyı `http://localhost:8787` olarak açın.

## 4. Derleme ve deploy

```sh
cd apps/yuzdeiki
export SITE_URL="https://<sizin-alan-adiniz>"
export CF_D1_DATABASE_ID="<uuid>"
export CF_KV_SESSION_ID="<kv id>"
bun run build:cf
bunx wrangler deploy --config dist/server/wrangler.json
```

`build:cf` Cloudflare hedefli Astro derlemesi yapar (`DEPLOY_TARGET=cloudflare`) ve bağ kimliklerini üretilen Wrangler dosyasına yazar. Görseller Cloudflare Images kullanmaz; bağ `passthrough` olarak ayarlıdır, böylece ücretli Images ürünü gerekmez.

DashCommerce burada native eklentidir. Worker Loaders ve Workers ücretli planı yalnızca EmDash kayıt defterinden kurulan sandbox eklentiler (DashCommerce Lite) için gerekir. Bu deneme Lite kullanmaz.

`wrangler.jsonc` her dakika bir cron tetikler. EmDash zamanlanmış işleri ve DashCommerce’in stok kilidi / terk edilmiş sepet taraması bu tetik ile çalışır.

## 5. Şema ve ilk içerik

EmDash 1.7, ilk istekte D1 şemasını kendisi uygular. Bunu yerelde `wrangler dev` (Miniflare) üzerinde gördük: boş D1, ilk sayfada tabloları oluşturdu.

Deploy’dan sonra siteyi açın. Yanıt `503` ve “Database migrations are required” ise şemayı elle uygulayın:

```sh
cd apps/yuzdeiki
bunx emdash migrate --status --from-config --d1 yuzdeiki --wrangler-config dist/server/wrangler.json
bunx emdash migrate --from-config --d1 yuzdeiki --wrangler-config dist/server/wrangler.json
```

İkinci komut hedefi sorar ve onay ister. Etkileşimsiz çalıştırmada önce `--status` çıktısındaki parmak izini alın, sonra aynı komuta `--expected-target-fingerprint <parmak-izi>` ekleyin.

İlk yönetici ve örnek katalog kurulum sihirbazındadır. Ayrı bir `emdash seed` adımı uzaktaki D1’e yazamaz; sihirbaz tohumu Workers üzerinden uygular.

1. `https://<sizin-alan-adiniz>/_emdash/admin` adresini açın. Sizi `/_emdash/admin/setup` sayfasına alır.
2. Site adı **Yüzde İki** kalsın. “Sample content” seçili olsun. **Continue**.
3. E-posta ve ad yazın. **Continue**, sonra **Create passkey**. Tarayıcının geçiş anahtarı penceresini onaylayın. Bu sürümde yönetici parolası yoktur; giriş passkey ile olur.
4. **Open the dashboard**.

Örnek katalogda LGS kitap adları vardır (örneğin “LGS Matematik Soru Bankası”). Bunlar platforma aittir, bir satıcıya bağlı değildir.

## 6. Para birimi, KDV ve kargo

İlk kurulumda mağaza ülkesi TR, para birimi TRY, KDV %0 ve KDV dahil olur. KDV oranını **Eklentiler → Ayarlar** içinden değiştirin. Oran 0 iken bile sipariş özetinde `KDV 0%` satırı görünür. Basılı kitap istisnası KDV Kanunu md. 13/n’dir; e-kitap bu istisnanın dışındadır ve genel oran %20’dir.

Kargo yalnızca Türkiye bölgesidir. Ücretler TRY’dir: Yurtiçi ₺49,90, Aras ₺54,90, MNG ₺52,90, PTT ₺39,90, Sürat ₺45,90. Bir satıcının kendi ara toplamı ₺1.500,00 ve üzerine çıkarsa o satıcının gönderisi ücretsizdir. Birden fazla satıcının fiziksel ürünü sepetteyse ücret satıcı başı eklenir.

Yönetim arayüzünün EmDash kabuğu `emdash-locale=tr` çereziyle Türkçedir. Vitrin bu çerezi yazar.

## 7. Satıcı, ürün, sipariş

1. Satıcı `/satici/basvuru` formunu doldurur (bireysel, şahıs şirketi veya limited/anonim, IBAN, TCKN).
2. Yönetici `POST /_emdash/api/plugins/dashcommerce/admin/vendors/approve` ile başvuruyu onaylar. iyzico anahtarları varsa alt üye işyeri açılır ve `subMerchantKey` satıcıya yazılır.
3. Satıcı `/satici/giris` ile girer, panelden kitap ekler. EmDash eklenti içerik API’si kaydı taslak açar; yönetici **İçerik → Products** ekranından yayımlar.
4. Müşteri `/odeme` sayfasında il, ilçe, mahalle, açık adres, isteğe bağlı posta kodu ve +90 telefon girer. TCKN boşsa iyzico’ya `11111111111` gider. Bireysel veya kurumsal fatura seçilir. Mesafeli satış ve ön bilgilendirme kutuları zorunludur.
5. Ödeme, seçili sağlayıcıya gider. Deneme modunda dönüş sayfası siparişi onaylar.
6. `vendor_ledger` içine hakediş (`pending`) ve komisyon satırları yazılır. Teslimattan sonra `POST /_emdash/api/plugins/dashcommerce/admin/ledger/approve` hakedişi onaylar; iyzico `paymentTransactionId` varsa `/payment/iyzipos/item/approve` çağrılır.

Yerel denemede `DASHCOMMERCE_TEST_PAYMENT=1` iken onay, bölünmüş ödemenin mock hesabını da açar. Bu, sandbox anahtarı olmadan hakediş satırını görmek içindir.

## 8. Yerel çalıştırma (deploy etmeden)

```sh
cd apps/yuzdeiki
cp .dev.vars.example .dev.vars
# .dev.vars içine emdash secrets generate çıktısını ve SITE_URL=http://localhost:8787 yazın
export SITE_URL="http://localhost:8787"
bun run build:cf
./node_modules/.bin/wrangler dev --config dist/server/wrangler.json --port 8787
```

Tarayıcı: `http://localhost:8787` ve kurulum için `http://localhost:8787/_emdash/admin`. `127.0.0.1` passkey kaydını bozar.

Yerel D1, Miniflare’in `.wrangler` durumundadır. `wrangler d1 execute yuzdeiki --local` komutunu, dev sunucusuyla aynı config ile verin:

```sh
./node_modules/.bin/wrangler d1 execute yuzdeiki --config dist/server/wrangler.json --local --command "SELECT name FROM sqlite_master WHERE type='table' LIMIT 5"
```

## 9. Sonraki turda değiştirilecekler

- `SITE_URL` gerçek alan adı ve iyzico canlı anahtarları
- Satıcı kitabının eklenti API’sinden doğrudan yayımlanması (bugün taslak kalır, yönetici yayımlar)
- DashCommerce yönetim sayfalarının gövde metinlerinin tamamı (menü ve EmDash kabuğu Türkçe; bazı form etiketleri hâlâ İngilizce)
- Passkey’i kaybederseniz yeni yöneticiyi `users` / `credentials` tabloları üzerinden kurtarın; yedek parola yoktur
