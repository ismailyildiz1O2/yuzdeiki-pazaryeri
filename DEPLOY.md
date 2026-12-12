# Yüzde İki deneme sitesini Cloudflare’e kurma

Bu depo, EmDash + DashCommerce ile çalışan çok satıcılı bir vitrindir. Çalışan site `apps/yuzdeiki` içindedir. Veri Cloudflare **D1**’de, dosyalar **R2**’dedir. Ayrıca EmDash yönetici oturumu için bir **KV** alanı gerekir; bu harici bir veritabanı değildir, Workers’ın kendi oturum deposudur.

Vitrin, ödeme ve satıcı paneli Türkçedir. Para birimi TRY’dir. Bu genel bir pazaryeridir: kitap, elektronik, giyim, market ve diğer kategoriler. KDV ürüne ve kategoriye göredir (basılı kitap %0, temel gıda %1, giyim %10, genel %20) ve KDV sayfasından değiştirilir. Fiyatlara KDV dahildir. Kargo desi bandına ve satıcı başına hesaplanır. Komisyon önce kategori oranıdır. Varsayılan ödeme sağlayıcısı **PayTR Pazaryeri**’dir. iyzico kayıtlıdır ve Ayarlar’dan seçilebilir. Kart çekmeyen deneme sağlayıcısı yalnızca `DASHCOMMERCE_TEST_PAYMENT=1` iken yüklenir; üretim Wrangler dosyasında bu değişken yoktur. Ayrıntı `DEGERLENDIRME.md` içindedir.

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

Yayındaki deneme zaten bu adlarla duruyor. Worker `yuzdeiki-pazaryeri` (`https://yuzdeiki-pazaryeri.taslakkitap.workers.dev`). D1 `yuzdeiki-db`. KV `yuzdeiki-sessions`. R2 `yuzdeiki-media`. Bu D1 boş başlatıldı; kurulum sihirbazı henüz çalışmadı. `seed.json` ve menü değişiklikleri sihirbaz “örnek içerik” ile çalışınca yazılır. Boş veritabanında görünen duyuru ve ana sayfa metinleri ise bileşenlerdeki yedek metinlerdir; onlar yeni derleme ile gelir.

`wrangler.jsonc` içindeki `database_id` ve KV `id` hâlâ yer tutucudur. Yerel `wrangler dev` bu yer tutucularla çalışır. Uzak deploy, canlı hesabın gerçek kimliklerini ister.

```sh
cd apps/yuzdeiki
bunx wrangler d1 create yuzdeiki-db
bunx wrangler r2 bucket create yuzdeiki-media
bunx wrangler kv namespace create yuzdeiki-sessions
```

`wrangler d1 create` çıktısındaki `database_id` değerini `wrangler.jsonc` içindeki `d1_databases[0].database_id` alanına yazın. `database_name` `yuzdeiki-db` kalır. Worker adı `yuzdeiki-pazaryeri` olur.

`wrangler kv namespace create yuzdeiki-sessions` çıktısındaki `id` değerini `kv_namespaces[0].id` alanına yazın. Bağ adı `SESSION` kalır; Cloudflare’deki ad alanı `yuzdeiki-sessions` olur.

R2’nin ayrı bir kimliği yoktur. Kova adı `yuzdeiki-media` olmalıdır.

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

PayTR varsayılandır. Anahtarlar Mağaza Paneli → Destek & Kurulum → Entegrasyon Bilgileri’ndedir. `PAYTR_TEST_MODE=1` iFrame isteğine `test_mode=1` yazar.

```sh
bunx wrangler secret put PAYTR_MERCHANT_ID
bunx wrangler secret put PAYTR_MERCHANT_KEY
bunx wrangler secret put PAYTR_MERCHANT_SALT
printf '%s' '1' | bunx wrangler secret put PAYTR_TEST_MODE
```

PayTR panelinde Bildirim URL şu olmalıdır (canlı alan adınızla):

`https://<sizin-alan-adiniz>/_emdash/api/plugins/dashcommerce/checkout/paytr-callback`

Bu adres `merchant_oid`, `status`, `total_amount` ve `hash` alanlarını form olarak alır, hash’i doğrular ve düz metin `OK` döner. Aynı `merchant_oid` tekrar gelirse yeniden sipariş açılmaz, yine `OK` döner. Başarılı dönüş `merchant_ok_url` teşekkür sayfasıdır; sipariş bildirimin `OK` almasıyla oluşur.

Hakediş, teslimat onayından sonra `POST https://www.paytr.com/odeme/platform/transfer` ile gider. İade `POST https://www.paytr.com/odeme/iade` adresinedir. Aynı üç değeri DashCommerce Ayarlar’ındaki PayTR mağaza no, merchant_key ve merchant_salt alanlarına da yazabilirsiniz; ortam değişkeni doluysa o kazanır.

iyzico isteğe bağlıdır. Sağlayıcıyı Ayarlar’dan `iyzico` yapın ve şunları verin:

```sh
bunx wrangler secret put IYZICO_API_KEY
bunx wrangler secret put IYZICO_SECRET_KEY
printf '%s' 'https://sandbox-api.iyzipay.com' | bunx wrangler secret put IYZICO_BASE_URL
```

Canlı iyzico tabanı `https://api.iyzipay.com` olur. `DASHCOMMERCE_TEST_PAYMENT` üretimde tanımlanmaz.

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
bunx emdash migrate --status --from-config --d1 yuzdeiki-db --wrangler-config dist/server/wrangler.json
bunx emdash migrate --from-config --d1 yuzdeiki-db --wrangler-config dist/server/wrangler.json
```

İkinci komut hedefi sorar ve onay ister. Etkileşimsiz çalıştırmada önce `--status` çıktısındaki parmak izini alın, sonra aynı komuta `--expected-target-fingerprint <parmak-izi>` ekleyin.

İlk yönetici ve örnek katalog kurulum sihirbazındadır. Ayrı bir `emdash seed` adımı uzaktaki D1’e yazamaz; sihirbaz tohumu Workers üzerinden uygular.

Kurulum kodunu **ilk deploy’dan önce** yazın. Değeri `wrangler.jsonc` içine koymayın:

```sh
cd apps/yuzdeiki
bunx wrangler secret put ADMIN_SETUP_TOKEN
```

Kod yoksa kurulum kapalıdır: şifre formu ve EmDash’in kendi kurulum sayfası ile API’leri 403 döner. Deploy biter bitmez kurulumu tamamlayın. Sayfayı `https://<sizin-alan-adiniz>/_emdash/admin/setup?kurulum=<kod>` ile açın; adres çubuğundaki kod çereze alınır ve URL’den düşer. **E-posta ve şifre ile kur** formunda **Kurulum kodu** alanını da doldurun. Yönetici oluştuktan sonra kurulum çağrıları 409 döner.

1. `https://<sizin-alan-adiniz>/_emdash/admin` adresini açın. Sizi `/_emdash/admin/setup` sayfasına alır.
2. Site adı **Yüzde İki** kalsın. “Sample content” seçili olsun. **Continue**.
3. E-posta ve ad yazın. **Continue**.
4. Aynı adımda **E-posta ve şifre ile kur** formunu doldurun. **Yönetici oluştur**. Geçiş anahtarı bu adımda isteğe bağlıdır; sonra Güvenlik ayarlarından eklenebilir.
5. Panel açılır. Çıkıştan sonra `/_emdash/admin/login` sayfasında e-posta ve şifre ile girilir. Geçiş anahtarı aynı sayfada durur.

Beş yanlış şifre, o e-postayı ve aynı IP’yi 15 dakika kilitler. Şifre değiştirmek için panelde **Şifre** sayfası vardır (`/_emdash/admin/plugins/dashcommerce/password`). Mevcut şifre yoksa (yalnızca geçiş anahtarıyla girilmişse) yeni şifre yeter.

**Şifremi unuttum** e-posta gönderir. Bunun için EmDash’te bir e-posta sağlayıcısı seçilmiş olmalıdır (Ayarlar → E-posta; SMTP veya kurulu bir gönderici). Sağlayıcı yoksa bağlantı gitmez ve ekranda D1 komutu anlatılır. Sıfırlama adresi `https://<site>/sifre-sifirla?token=…` biçimindedir, tek kullanımlıktır ve 30 dakika geçerlidir.

E-posta yokken şifreyi elle yazmak için, `apps/yuzdeiki` içinde:

```sh
node scripts/reset-admin-password.mjs yonetici@example.com 'yeni-sifre-123'
./node_modules/.bin/wrangler d1 execute yuzdeiki-db --remote --config dist/server/wrangler.json --command "<yazdırılan SQL>"
```

Komut, kullanıcının `users` satırı duruyorsa `auth:password` kimlik kaydını PBKDF2-SHA256 (100000 tur) ile yazar ve kilit sayacını siler. Yerelde `--remote` yerine `--local` kullanın. Canlı `yuzdeiki-db` boşken bu komut, kurulum sihirbazı yöneticiyi oluşturduktan sonra işe yarar. Parola özeti ayrı bir tablo açmaz; EmDash’in mevcut `_plugin_storage` tablosundadır ve şema ilk istekteki göçlerle gelir.

Örnek katalog genel pazaryeridir (kitap, elektronik, giyim, market ve diğer kategoriler). Ana menü bu kategorileri gösterir. Ürünler platforma aittir, bir satıcıya bağlı değildir. Canlı D1 boş olduğu için bu içerik, sihirbaz çalışana kadar sitede yoktur.

## 6. Para birimi, KDV ve kargo

İlk kurulumda mağaza ülkesi TR, para birimi TRY, ödeme sağlayıcısı PayTR ve fiyatlar KDV dahil olur. KDV ürünün oranıdır; yoksa kategori (kitap %0, temel gıda %1, giyim %10, diğer %20). Eşlemeyi **KDV** sayfasından değiştirin. Sipariş özeti KDV’yi orana göre ayırır.

Kargo yalnızca Türkiye bölgesidir. Taban ücretler: Yurtiçi ₺49,90, Aras ₺54,90, MNG ₺52,90, PTT ₺39,90, Sürat ₺45,90. Desi 3’ü aşınca bant yükselir. Bir satıcının kendi ara toplamı ₺1.500,00 ve üzerine çıkarsa o satıcının gönderisi ücretsizdir. Birden fazla satıcıda ücret satıcı başı eklenir.

Yönetim arayüzünün EmDash kabuğu `emdash-locale=tr` çereziyle Türkçedir. Vitrin bu çerezi yazar.

## 7. Satıcı, ürün, sipariş

1. Satıcı `/satici/basvuru` formunu doldurur (bireysel, şahıs şirketi veya limited/anonim, IBAN, TCKN).
2. Yönetici `POST /_emdash/api/plugins/dashcommerce/admin/vendors/approve` ile başvuruyu onaylar. IBAN varsa PayTR hakediş hesabı açılır. iyzico anahtarları ve sağlayıcı iyzico ise alt üye işyeri de açılır.
3. Satıcı `/satici/giris` ile girer, panelden ürün ekler (kategori, marka, isteğe bağlı beden/renk). Kayıt taslak açılır; yönetici **İçerik → Ürünler** ekranından yayımlar.
4. Müşteri `/odeme` sayfasında il, ilçe, mahalle, açık adres, isteğe bağlı posta kodu ve +90 telefon girer. Bireysel veya kurumsal fatura seçilir. Mesafeli satış ve ön bilgilendirme kutuları zorunludur.
5. PayTR iFrame’i açılır. Bildirim URL siparişi yazar. Deneme sağlayıcısı seçiliyse dönüş sayfası siparişi onaylar.
6. `vendor_ledger` içine hakediş (`pending`) ve komisyon satırları yazılır. Teslimattan sonra `POST /_emdash/api/plugins/dashcommerce/admin/ledger/approve` hakedişi onaylar ve PayTR’da `platform/transfer` çağırır. Sağlayıcı iyzico ise ve `paymentTransactionId` varsa kalem onayı gider.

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

Yerel D1, Miniflare’in `.wrangler` durumundadır. Uzak veritabanının adı `yuzdeiki-db` olduğu için yerel komutta da aynı adı verin:

```sh
./node_modules/.bin/wrangler d1 execute yuzdeiki-db --config dist/server/wrangler.json --local --command "SELECT name FROM sqlite_master WHERE type='table' LIMIT 5"
```

## 9. Sonraki turda değiştirilecekler

- `SITE_URL` gerçek alan adı, PayTR panelindeki Bildirim URL ve canlı `PAYTR_*` anahtarları (`PAYTR_TEST_MODE` kaldırılır)
- Satıcı ürününün eklenti API’sinden doğrudan yayımlanması (bugün taslak kalır, yönetici yayımlar)
- PayTR canlı mağaza anahtarıyla gerçek iFrame ve transfer denemesi (hash ve gövde birim testte)
- Passkey’i kaybederseniz yeni yöneticiyi `users` / `credentials` tabloları üzerinden kurtarın; yedek parola yoktur
