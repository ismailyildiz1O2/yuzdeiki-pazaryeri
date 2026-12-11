# Değerlendirme: Türkçe, TRY ve iyzico pazaryeri

Deneme `apps/yuzdeiki` üzerindedir. Yerelde `wrangler dev` (Miniflare) ile yeniden gezildi. Uzak hesaba deploy edilmedi.

## Ne çalışıyor

- Vitrin dili Türkçe: sepet, ödeme, teşekkür, yasal sayfalar, çerez şeridi, satıcı başvurusu ve paneli. Fiyatlar `tr-TR` ile **₺319,80** biçiminde. EmDash yönetim kabuğu `emdash-locale=tr` çereziyle Türkçe (Kontrol Paneli, Siparişler, Kullanıcılar). DashCommerce menü etiketleri de Türkçe (Siparişler, Satıcılar, Kargo, KDV, Ayarlar).
- Para birimi TRY. KDV dahil. Varsayılan oran **%0**. Gerekçe: 3065 sayılı KDV Kanunu md. 13/n ve 22.2.2019 tarihinden beri geçerli tebliğ. Basılı kitap ve süreli yayının yurt içi teslimi KDV’den istisnadır. Poşetlenerek satılanlar ve e-kitap istisna dışındadır; e-kitapta genel oran %20’dir. Oran `settings:flatTaxRatePercent` ile değişir. %0 iken sipariş özetinde **KDV 0%** satırı durur. Oran yükselirse tutar fiyattan ayrıştırılır, üstüne eklenmez.
- Adres: 81 il ve ilçeleri, mahalle, açık adres, isteğe bağlı posta kodu, telefon +90. TCKN isteğe bağlı; boşsa iyzico alıcı kimliğine `11111111111` yazılır. Bireysel / kurumsal fatura, vergi dairesi ve vergi no alınır. Ödemede mesafeli satış ve ön bilgilendirme onayı zorunludur.
- Kargo yalnız Türkiye. Yurtiçi, Aras, MNG, PTT, Sürat. Ücret satıcı başınadır; satıcı ara toplamı ₺1.500,00 ve üzerindeyse o gönderi ücretsizdir.
- Yasal taslaklar `/yasal/*` altındadır ve avukat incelemesi gerektiği yazılır: KVKK, çerez, mesafeli satış, ön bilgilendirme, 14 gün cayma, satıcı sözleşmesi.
- Satıcı `/satici/basvuru` ile başvurur. Yönetici onayı `admin/vendors/approve` ile hesabı aktifleştirir. iyzico anahtarı varsa alt üye işyeri (`PERSONAL`, `PRIVATE_COMPANY`, `LIMITED_OR_JOINT_STOCK_COMPANY`, IBAN) açılır. Satıcı şifreyle `/satici` paneline girer; passkey yönetici oturumundan ayrıdır.
- Yerel doğrulama (deneme ödemesi, `DASHCOMMERCE_TEST_PAYMENT=1`): satıcı **Karaköy Yayınları** onaylandı, **LGS Fen Bilimleri Soru Bankası** (₺289,00) eklendi, müşteri İstanbul / ilçe adresi ve Yurtiçi Kargo (₺49,90) ile ödedi. Sipariş **#1002**, toplam **₺338,90**, KDV 0%. Defter:
  - Hakediş ₺260,10 (yüzde 10 komisyon düşülmüş), durum `pending`
  - Komisyon ₺28,90, durum `pending`
- iyzico sağlayıcısı çekirdekte kayıtlıdır (`iyzico`). İstek imzası IYZWSv2 ve HMAC-SHA256’dır (`crypto.subtle`, Node SDK yok). Checkout Form gövdesi sepet kalemine `subMerchantKey` ve `subMerchantPrice` koyar. İade ve kalem onayı (`/payment/iyzipos/item/approve`) fonksiyonları vardır. `admin/ledger/approve` hakedişi onaylar ve iyzico işlem kimliği varsa onayı çağırır. İmza ve gövde birim testten geçti. Herkese açık sandbox anahtarı olmadığı için canlı sandbox çağrısı yapılmadı.
- Deneme sağlayıcısı üretim Wrangler ayarında kapalıdır. Yalnızca `DASHCOMMERCE_TEST_PAYMENT=1` iken yüklenir.

## Ne eksik

- iyzico sandbox veya canlı anahtarla gerçek 3D ödeme ve alt üye oluşturma bu ortamda denenmedi. Anahtarlar `IYZICO_API_KEY`, `IYZICO_SECRET_KEY`, `IYZICO_BASE_URL` ile verilir.
- Satıcının eklediği kitap EmDash eklenti API’sinde taslak kalır. `content.publish` bu bağlamda yok. Yönetici içerik ekranından yayımlar. Yerel doğrulamada satır `published` yapıldı ki müşteri kitabı görebilsin.
- DashCommerce form etiketleri, yardım metinleri, doğrulama hataları, e-posta konuları, boş durumlar ve duyuru şeridi Türkçedir. Yeni kurulum tohumu da Türkçedir. EmDash çekirdeğinin Türkçe kataloğunda karşılığı olmayan dizgeler (geçiş anahtarı, bazı sistem düğmeleri) ve tarayıcının geçiş anahtarı penceresi İngilizce kalır. Stripe veya iyzico’nun kendi ödeme sayfasının dili sağlayıcıya aittir; iyzico isteğine `locale: tr` gider.
- Hakediş onayı yönetim API’sindedir; satıcı panelinde yalnızca liste vardır. iyzico `paymentTransactionId` deneme ödemesinde yoktur, bu yüzden onay yerelde durumu `approved` yapar, iyzico’ya gitmez.
- Yasal metinler taslaktır.

## iyzico’nun bu koda oturması

Çekirdek payı kuruş cinsinden hesaplar. iyzico’ya çevrilirken tutar `349.00` gibi ondalığa döner. Alt üye anahtarı satıcının `paymentAccounts.iyzico.accountReference` alanındadır. Checkout Form dönüş adresi `successUrl` olur; ödeme sayfası `paymentPageUrl` adresine gider. Sunucu bildirimi, gövdesi gizli anahtarla imzalanmış `charge.succeeded` olayı olarak `/checkout/webhook?provider=iyzico` ucuna gelir. Teslimattan sonra `admin/ledger/approve` kalemi onaylar. Bu, iyzico’nun parayı ödeme anında değil onaydan sonra satıcıya bırakmasına uyar.
