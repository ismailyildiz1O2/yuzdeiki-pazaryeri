# Değerlendirme: Yüzde İki çok satıcılı deneme

Deneme `apps/yuzdeiki` altındadır. EmDash 1.7.1 + DashCommerce (`@dashcommerce/core`, bu deponun `packages/core` paketi) Cloudflare Workers üzerinde, veritabanı D1, medya R2 olacak şekilde derlendi. Yerelde `wrangler dev` (Miniflare) ile uçtan uca gezildi. Uzak hesaba deploy edilmedi.

## Ne çalışıyor

- Vitrin açılıyor. Site adı **Yüzde İki**. Örnek katalogda LGS kitap başlıkları var. Mağaza, ürün, sepet ve ödeme sayfaları Workers üzerinde yanıt veriyor.
- İlk yönetici `/_emdash/admin/setup` sihirbazıyla kuruluyor. Giriş **passkey**. Parola yok. Yerelde sanal bir passkey ile yönetici açıldı (`admin@yuzdeiki.com`).
- D1 şeması ilk istekte oluşuyor (EmDash 1.7 çalışma anı göçü). İçerik, kurulum sihirbazındaki “Sample content” ile D1’e yazılıyor.
- **Test payment (manual)** (`mock`) Stripe olmadan ödeme yolunu kapatıyor. Türkiye’de Stripe kullanılamadığı için bu turda gerçek bir PSP bağlanmadı. Müşteri dönüş sayfası deneme webhook’unu kendisi gönderiyor; kart çekilmiyor.
- Satıcı kaydı, satıcıya bağlı ürün, sepet, Türkiye kargo bölgesi (“Standart kargo”, 4,99 USD) ve sipariş çalıştı.
- Sipariş satıcıya bölünüyor. Doğrulanan sipariş **#1001**:
  - Ürün: LGS Fen Bilimleri Soru Bankası, 24,99 USD, `vendorId` satıcıya yazılı
  - Kargo: 4,99 USD
  - Toplam: 29,98 USD, durum `processing` / `paid`, sağlayıcı `mock`
  - `providerSplitRequested: true`
  - `providerSplits`: satıcı hesabı `IYZ_SUB_KARAKOY` için **22,49 USD** (yüzde 10 komisyon düşülmüş satır), platform kalanı **7,49 USD** (2,50 komisyon + 4,99 kargo)
  - Stok defteri (`inventory_ledger`): `reason: order_paid`, `delta: -1`
- Yönetici sipariş ekranı “Split settlement” kutusunda bu payı gösteriyor.
- Stripe Connect kapalıyken satıcı ekranı açılıyor, çünkü `mock` sağlayıcısı `capabilities.splits` bildiriyor. Üründeki satıcı alanı da bu durumda seçilebilir (aşağıdaki hata düzeltildi).

## Ne çalışmıyor veya kasıtlı olarak yok

- **iyzico yok.** Para birimi USD. Arayüz dili İngilizce. TRY ve Türkçe bu turun dışında bırakıldı.
- **Satıcı girişi yok.** “Satıcı ürün ekler” akışı, satıcının kendi paneli değil. Platform yöneticisi **Vendors** ekranında satıcıyı açar, ürünü EmDash içerik editöründe oluşturur ve **Vendor** alanına bağlar. Doğrulama bu API ile yapıldı (editörün kullandığı `POST /_emdash/api/content/products`). Ayrı bir vendor rolü veya vitrin paneli yok.
- **Komisyon / ödeme defteri satırı yok.** `vendor_payouts` koleksiyonu yalnızca Stripe `payout.*` olaylarından dolar. Stripe dışı bölmede bu tabloya satır yazılmaz. Siparişteki `vendorSplits` alanı (satıcı payı + `platformFee`) tanımlı ama hiçbir yerde doldurulmuyor. Komisyon, siparişin `providerSplits.platformRemainder` değerinin içinde durur; kargo ile toplanmış haldedir, ayrı bir “komisyon” satırı değildir. Yönetimdeki **Sync payouts** hâlâ Stripe hesabı ister.
- Sipariş kaleminde SKU boş görünür (`SKU —`). Üründe SKU vardır; sipariş kalemini yazan kod SKU’yu boş bırakır.
- Sipariş ayrıntısı satıcı adı yerine ham satıcı kimliğini basar.
- Deneme ödemesi üretim için güvenli değildir. Webhook sırrı sabit `test-secret` olmak zorundadır ve dönüş sayfası bu olayı tarayıcıdan gönderir. Sırrı bilen biri ödenmemiş bir taslağı ödendi yapabilir.
- Abonelik ile satıcı ürünü aynı sepette reddedilir. Stripe Connect yolu da tek satıcılı sepet ister; birden fazla satıcı yalnızca `capabilities.splits` bildiren sağlayıcıda (Flutterwave, Paystack, bu denemedeki `mock`) hesaplanır.
- İade, bölünmüş ödemede platform bakiyesinden düşer. Satıcı payı otomatik geri alınmaz. Ekrandaki uyarı bunu söyler. iyzico sepet kalemi iadesi bunu karşılamaz.
- Uzak Cloudflare hesabına deploy edilmedi. Yerel Miniflare D1’de FTS tabloları da oluştu. Uzak D1 bir FTS ifadesini reddederse `emdash migrate` çıktısına bakmak gerekir. Bu turda uzak D1 denenmedi.
- Arama, blog ve vitrinin geri kalanı başlangıç temasından geliyor; metinlerin çoğu hâlâ İngilizce ve mug/tee döneminden kalan yazılar duruyor. Yalnızca site adı, manşet ve iki ürün başlığı LGS’ye çekildi.

## Bu turda düzeltilen hatalar

Deneme, bunları düzeltmeden satıcıya ürün bağlayıp Türkiye adresine bölünmüş sipariş çıkaramıyordu.

1. **Satıcı seçici yalnızca Stripe’a bakıyordu.** `chargesEnabled` false olan (Stripe Connect’i olmayan) satıcıda açılır liste kilitleniyordu. Aktif `paymentAccounts` kaydı olan satıcı da seçilebilir oldu.
2. **Ürün kaydı `vendor_id` alanını doğrulamıyordu.** Koleksiyon alanı `vendor_id`, doğrulama ise yalnız `vendorId` okuyordu. İkisi de kabul ediliyor; aktif ödeme hesabı olmayan satıcıya ürün bağlamak reddediliyor.
3. **Varsayılan kargo yalnız ABD’ydi.** İlk kurulumda Türkiye için düz fiyatlı “Standart kargo” bölgesi de yazılıyor. Tutar hâlâ USD.
4. **`mock` sağlayıcısı çalışma anında kayıtlı değildi** ve webhook gövdesindeki `splitSettlement` alanını okumuyordu. Sağlayıcı artık eklenti ayağa kalkınca kaydoluyor, dönüş adresine tutar ve bölüşüm ekliyor, webhook’taki settlement’ı siparişe yazılacak biçime çeviriyor. Dönüş sayfası `?mock=1` görünce deneme webhook’unu gönderip sonra siparişi yokluyor.

## iyzico pazaryeri (alt üye işyeri) ne ister

DashCommerce’in Stripe dışı bölme yolu buna uygun bir omurga. Çekirdek fiyatı ve payı hesaplar (`packages/core/src/vendors/provider-split.ts`). Sağlayıcı yalnızca verilen `allocations` listesini kendi API’sine yollar. Paystack ve Flutterwave bu sözleşmeyle duruyor. iyzico için yeni bir paket (örneğin `packages/iyzico`) aynı `PaymentProvider` arayüzünü uygulamalı ve site `src/middleware.ts` içinde `registerPaymentProvider` çağırmalı. `astro.config.mjs` içinde `dashcommerce({ allowedHosts: ["api.iyzipay.com", "sandbox-api.iyzipay.com"] })` gerekir. Ayarlarda sağlayıcı kimliği `iyzico` olur; anahtarlar `settings:iyzicoSecretKey` ve `settings:iyzicoWebhookSecret` olarak durur.

Eşleme kabaca şöyledir:

| DashCommerce | iyzico |
|---|---|
| `createPayoutAccount` / satıcıdaki `accountReference` | Alt üye işyeri oluşturma (`/onboarding/submerchant`). Dönen `subMerchantKey` hesabın referansı olur. Şahıs, şahıs şirketi ve limited için gövde ayrıdır; bugünkü form yalnız bir hesap numarası ister, tüzel tür ve IBAN/TCKN alanları eklenmeli. |
| `initCheckout` içindeki `allocations[].amountMinor` | Ödeme isteğindeki `basketItems[].subMerchantPrice`. Platform kalanı (`platformRemainderMinor`) iyzico komisyonu ve pazaryeri hakedişinden ayrı tutulmalı. iyzico kendi komisyonunu ayrıca keser; `splitSettlement.providerFeeMinor` bu kesinti içindir. |
| `charge.succeeded` + `splitSettlement` | Ödeme sonucu ve `itemTransactions`. Çekirdek bunu `order.providerSplits` olarak yazar. Bugün `vendor_payouts` yazılmaz. |
| Webhook imzası | iyzico’nun bildirim imzası `verifyWebhook` içinde, ham gövde ile. Uç `POST /_emdash/api/plugins/dashcommerce/checkout/webhook?provider=iyzico`. |
| Para birimi | Pazaryeri pratikte **TRY**. `TRY` tabloda var, 2 ondalık (kuruş). Ayarlardan açılır. Ürün fiyatları kuruş tam sayısı olmalıdır. USD fiyatla iyzico çağrısı reddedilir; `CurrencyNotSupportedError` bu reddi 400’e çevirir. |

Asıl tasarım farkı **onay (approval)** adımıdır. Stripe Connect parayı ödeme anında satıcıya aktarır. iyzico pazaryerinde alt üye tutarı, siz `POST /payment/iyzipos/item/approve` (veya güncel onay ucu) çağırana kadar iyzico’da bekler. Mevcut `PaymentProvider` arayüzünde “sevkiyattan sonra payı serbest bırak” yoktur. Kitap kargosu için bu şart. İki yol var:

1. Ödeme webhook’unda hemen onaylamak. Para erken çıkar; iade zorlaşır. Deneme için kısa, canlı için yanlış.
2. Arayüze `approveVendorShare` gibi bir yöntem eklemek. Sipariş “completed” olunca yönetici veya bir kargo kancası onay çağırır, sonuç `vendor_payouts` (veya yeni bir hakediş koleksiyonu) satırına yazılır. Çekirdekte bugün bu koleksiyon Stripe’a özeldir; iyzico için ya genelleştirilir ya da siparişin `providerSplits` kaydı “onaylandı / bekliyor” durumunu da taşır.

3D Secure zorunlu. iyzico Checkout Form tarayıcıda açılır; bu, sağlayıcının `checkoutStyles: ["on_page"]` bildirmesi ve vitrinin mevcut on-page istemcisine bir script bağlamasıyla örtüşür. Düz “hosted redirect” tek başına yetmeyebilir.

İade: iyzico bölünmüş sepette kalem bazında iade ve alt üyeden geri çekme yapabilir. Çekirdek bugün satıcı payını geri almaz ve `capabilities.splitRefunds: false` denirse iadeyi sağlayıcıya sormadan reddeder. Kitap iadesi isteniyorsa iyzico adaptörü iadeyi kalemlere bölmeli ve çekirdeğin “platform öder” varsayımı gözden geçirilmelidir.

Türkçe arayüz ayrı bir iştir. Yönetici metinleri `@emdash-cms/admin` çevirilerindedir; Türkçe paketinin tam olup olmadığı ayrıca bakılmalıdır. Vitrin cümleleri `apps/yuzdeiki/src` içinde İngilizce sabittir (sepet, ödeme, teşekkür). İçerik kayıtlarının `locale` alanı bu denemede `en` geldi. Türkçe vitrin için bu dizgilerin çevrilmesi ve EmDash yerelinin `tr` yapılması gerekir. Para birimini TRY yapmak arayüz çevirisinden bağımsızdır: ayar + fiyat haritası + iyzico’nun TRY zorunluluğu.

Kısa sıra: önce TRY fiyatlar ve mağaza ülkesi TR (kargo zaten var), sonra iyzico sandbox anahtarları ve alt üye oluşturma, sonra Checkout Form + webhook ile `providerSplits`, en son sevkiyat onayını çekecek yeni bir sağlayıcı yöntemi ve Türkçe vitrin metinleri.
