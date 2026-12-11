# Değerlendirme: Türkçe, TRY ve iyzico pazaryeri

Deneme `apps/yuzdeiki` üzerindedir. Yerelde `wrangler dev` (Miniflare) ile yeniden gezildi. Uzak hesaba deploy edilmedi.

## Ne çalışıyor

- Vitrin dili Türkçe: sepet, ödeme, teşekkür, yasal sayfalar, çerez şeridi, satıcı başvurusu ve paneli. Fiyatlar `tr-TR` ile **₺319,80** biçiminde. EmDash yönetim kabuğu `emdash-locale=tr` çereziyle Türkçe (Kontrol Paneli, Siparişler, Kullanıcılar). DashCommerce menü etiketleri de Türkçe (Siparişler, Satıcılar, Kargo, KDV, Ayarlar).
- Para birimi TRY. Fiyatlar KDV dahil. Tek bir %0 varsayılanı yok. Ürünün kendi oranı, yoksa kategori oranı (basılı kitap %0, temel gıda %1, giyim %10, genel %20) uygulanır. Eşleme KDV sayfasında `categoryKdvRates` ile değişir. Sipariş özeti ve makbuz KDV’yi orana göre ayırır; tutar fiyattan ayrıştırılır, üstüne eklenmez.
- Kategoriler ağaçtır (Kitap & Kırtasiye, Elektronik, Moda, Ev & Yaşam, Kozmetik, Anne & Bebek, Spor, Oyuncak, Süpermarket). Kategori sayfasında alt kategori, arama ve süzgeç vardır. Satıcı ürün eklerken kategori seçer. Marka alanı ve, giyimde, beden/renk varyantı (stok, fiyat, SKU, barkod) vardır.
- Adres: 81 il ve ilçeleri, mahalle, açık adres, isteğe bağlı posta kodu, telefon +90. TCKN isteğe bağlı; boşsa iyzico alıcı kimliğine `11111111111` yazılır. Bireysel / kurumsal fatura, vergi dairesi ve vergi no alınır. Ödemede mesafeli satış ve ön bilgilendirme onayı zorunludur.
- Kargo yalnız Türkiye. Yurtiçi, Aras, MNG, PTT, Sürat. Ücret satıcı başına ve desi bandınadır (0–3, 3–10, 10–30). Satıcı ara toplamı ₺1.500,00 ve üzerindeyse o gönderi ücretsizdir. Komisyon önce kategori oranıdır (`categoryCommissionRates`), yoksa satıcı oranı, o da yoksa mağaza varsayılanı. Defter bu payı yazar.
- Yasal taslaklar `/yasal/*` altındadır ve avukat incelemesi gerektiği yazılır: KVKK, çerez, mesafeli satış, ön bilgilendirme, 14 gün cayma, satıcı sözleşmesi.
- Satıcı `/satici/basvuru` ile başvurur. Yönetici onayı `admin/vendors/approve` ile hesabı aktifleştirir. iyzico anahtarı varsa alt üye işyeri (`PERSONAL`, `PRIVATE_COMPANY`, `LIMITED_OR_JOINT_STOCK_COMPANY`, IBAN) açılır. Satıcı şifreyle `/satici` paneline girer; passkey yönetici oturumundan ayrıdır.
- Yerel doğrulama (deneme ödemesi, `DASHCOMMERCE_TEST_PAYMENT=1`): iki satıcı, karışık sepet. **Karaköy Yayınları** kitabı **Yüzde İki Roman** (₺289,00, KDV %0, 1 desi, kategori komisyonu %8) ve **Kadıköy Elektronik** ürünü **Kablosuz Kulaklık** (₺500,00, KDV %20, 8 desi, kategori komisyonu %12). Yurtiçi Kargo iki gönderi: ₺49,90 + ₺89,90. Sipariş **#1003**, toplam **₺928,80**. Özet: **KDV 0% ₺0,00** ve **KDV 20% ₺83,33**. Defter:
  - Kitap hakediş ₺265,88, komisyon ₺23,12
  - Elektronik hakediş ₺440,00, komisyon ₺60,00
  - İkisi de `pending`
- Varsayılan sağlayıcı PayTR’dır (`paytr`). iFrame token `https://www.paytr.com/odeme/api/get-token`, hash HMAC-SHA256 ve Web Crypto. Bildirim URL `checkout/paytr-callback` hash’i doğrular, aynı `merchant_oid` için ikinci sipariş açmaz ve `OK` döner. Teslimat onayı `https://www.paytr.com/odeme/platform/transfer` çağırır. İade `https://www.paytr.com/odeme/iade` adresinedir. Hash birim testten geçti. Canlı PayTR mağazası bu ortamda yoktur.
- iyzico (`iyzico`) duruyor ve Ayarlar’dan seçilir. İmzası IYZWSv2’dir. Hakediş onayı, sağlayıcı iyzico ve `paymentTransactionId` varsa kalem onayı çağırır.
- Deneme sağlayıcısı üretim Wrangler ayarında kapalıdır. Yalnızca `DASHCOMMERCE_TEST_PAYMENT=1` iken yüklenir.

## Ne eksik

- iyzico sandbox veya canlı anahtarla gerçek 3D ödeme ve alt üye oluşturma bu ortamda denenmedi. Anahtarlar `IYZICO_API_KEY`, `IYZICO_SECRET_KEY`, `IYZICO_BASE_URL` ile verilir.
- Satıcının eklediği ürün EmDash eklenti API’sinde taslak kalır. `content.publish` bu bağlamda yok. Yönetici içerik ekranından yayımlar. Yerel doğrulamada satır `published` yapıldı ki müşteri ürünü görebilsin.
- DashCommerce form etiketleri, yardım metinleri, doğrulama hataları, e-posta konuları, boş durumlar ve duyuru şeridi Türkçedir. Yeni kurulum tohumu da Türkçedir. EmDash çekirdeğinin Türkçe kataloğunda karşılığı olmayan dizgeler (geçiş anahtarı, bazı sistem düğmeleri) ve tarayıcının geçiş anahtarı penceresi İngilizce kalır. Stripe veya iyzico’nun kendi ödeme sayfasının dili sağlayıcıya aittir; iyzico isteğine `locale: tr` gider.
- Hakediş onayı yönetim API’sindedir; satıcı panelinde yalnızca liste vardır. iyzico `paymentTransactionId` deneme ödemesinde yoktur, bu yüzden onay yerelde durumu `approved` yapar, iyzico’ya gitmez.
- Yasal metinler taslaktır.

## iyzico’nun bu koda oturması

Çekirdek payı kuruş cinsinden hesaplar. iyzico’ya çevrilirken tutar `349.00` gibi ondalığa döner. Alt üye anahtarı satıcının `paymentAccounts.iyzico.accountReference` alanındadır. Checkout Form dönüş adresi `successUrl` olur; ödeme sayfası `paymentPageUrl` adresine gider. Sunucu bildirimi, gövdesi gizli anahtarla imzalanmış `charge.succeeded` olayı olarak `/checkout/webhook?provider=iyzico` ucuna gelir. Teslimattan sonra `admin/ledger/approve` kalemi onaylar. Bu, iyzico’nun parayı ödeme anında değil onaydan sonra satıcıya bırakmasına uyar.
