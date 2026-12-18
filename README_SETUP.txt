AIRDROP NOKTASI REWARDS — ÖNİZLEME / YAYINLAMA NOTLARI

DOSYALAR
- index.html: Güncellenmiş mobil web uygulaması önizlemesi
- tonconnect-manifest.json: TON Connect manifest şablonu
- airdrop-icon.png: TON Connect uygulama ikonu (180x180 PNG)

TARAYICIDA ÖNİZLEME
index.html dosyasını Chrome ile aç. Arayüz, carousel, Pusula sekmeleri, dil değişimi ve hesap hareketleri paneli bu yerel önizlemede çalışır.

TON CONNECT HAKKINDA ÖNEMLİ
TON Connect cüzdan bağlantısı file:// üzerinden çalışmaz. Cüzdan sağlayıcılarının manifest dosyasını herkese açık HTTPS adresinden okuyabilmesi gerekir. Bu nedenle gerçek cüzdan seçicisi yalnızca uygulama HTTPS alan adına yayınlandıktan ve manifest güncellendikten sonra çalışır.

YAYINA ALMADAN ÖNCE
1. index.html, tonconnect-manifest.json ve airdrop-icon.png dosyalarını aynı HTTPS site kök dizinine yükle.
2. tonconnect-manifest.json içindeki YOUR-APP-DOMAIN.example değerini gerçek alan adınla değiştir. Örnek: https://app.seninalanadin.com
3. iconUrl alanı aynı alan adındaki /airdrop-icon.png dosyasını göstermeli.
4. Manifest GET isteğiyle herkes tarafından erişilebilir olmalı; giriş istememeli ve CORS engeli olmamalı.
5. Daha sonra Telegram WebApp bot menüsüne bu HTTPS uygulama adresini ekleyebilirsin.

GÜVENLİK / SINIRLAR
- Bu paket arayüz prototipidir. Bakiyeler ve cüzdan bağlama görev ödülü tarayıcı içi demo davranışıdır.
- Hiçbir TON transferi gönderilmez. Çekim butonu yalnızca örnek talep davranışını gösterir.
- Üretimde ödül, çekim ve kullanıcı kimliği sunucu tarafında doğrulanmalı; Telegram initData backend'de doğrulanmadan güvenilir kabul edilmemelidir.
- Bu tek dosyalık prototip TON Connect vanilla JS UI paketi kullanır. React/Vite projesine taşındığında @tonconnect/ui-react ile entegre edilebilir.
