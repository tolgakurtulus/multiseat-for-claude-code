# Multiseat for Claude Code (Türkçe)

**Birden fazla Claude Code hesabı arasında, oturumu kapatmadan geçiş yap: VS Code'da ve terminalde.**

> **Resmî değildir.** Bu proje Anthropic ile bağlantılı değildir, onun tarafından onaylanmamış veya desteklenmemiştir. "Claude" ve "Claude Code" Anthropic, PBC'nin ticari markalarıdır.

Her hesap kendi klasöründe kendi oturumunu tutar; bu yüzden geçiş yapmak seni hiçbir hesaptan çıkarmaz. Konuşma geçmişini hesaplar arasında **ortak** da tutabilirsin, **ayrı** da; her hesap için sen seçersin.

## Kurulum

### VS Code eklentisi (önerilen)

1. VS Code'u aç ve **Eklentiler**'e git (macOS'ta `Cmd+Shift+X`, Windows/Linux'ta `Ctrl+Shift+X`).
2. **Multiseat for Claude Code** (yayıncı: *Tolga Kurtuluş*) diye ara ve **Install**'a tıkla. İstersen `Cmd/Ctrl+P` ile açılan kutuya `ext install tolgakurtulus.multiseat-for-claude-code-vscode` yazabilir ya da [Marketplace sayfasına](https://marketplace.visualstudio.com/items?itemName=tolgakurtulus.multiseat-for-claude-code-vscode) gidebilirsin.
3. VS Code **"Do you trust the publisher?"** (yayıncıya güveniyor musun?) diye sorar. Yeni yayıncılar bir alan adı doğrulayana kadar *not verified* görünür, yani bu beklenen bir durumdur. Kaynak kodun tamamı GitHub'da; istersen önce göz at, sonra **Trust Publisher & Install**'ı seç.

Resmî **Claude Code** eklentisine de ihtiyacın var. Multiseat onu yapılandırır, yerine geçmez.

### Komut satırı aracı (isteğe bağlı)

Node.js 20+ gerekir. Henüz npm'de yok, şimdilik kaynaktan derle:

```sh
git clone https://github.com/tolgakurtulus/multiseat-for-claude-code.git
cd multiseat-for-claude-code
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm --filter multiseat-for-claude-code pack --pack-destination "$PWD"
npm install -g ./multiseat-for-claude-code-*.tgz
multiseat --help
```

## VS Code'da adım adım

Bu anlatım `is` adında ikinci bir hesap ekler, ona geçer ve geri döner. Hiçbir adım seni bir hesaptan çıkarmaz.

**1. Durum çubuğundaki öğeyi bul.** Kurulumdan sonra pencerenin sol altında bir hesap simgesi ve aktif hesabın adı görünür, başta `default`. Geçiş yapmak için istediğin zaman ona tıkla.

**2. Hesap ekle.** Komut Paleti'ni aç (`Cmd/Ctrl+Shift+P`) ve **Multiseat: Add Account** komutunu çalıştır.
- Kısa bir ad yaz, örneğin `is` (harf, rakam, `-` ve `_`).
- Hesabın konuşmaları nasıl saklayacağını seç: **Shared sessions** (varsayılan hesapla aynı geçmiş ve hafıza, önerilen) ya da **Separate sessions** (kendi özel geçmişi). Sonradan değiştirilebilir.
- *Added "is". Switch to it now?* mesajı çıkar, **Switch**'e tıkla.

**3. Pencereyi yeniden yükle.** *Reload the window to apply?* sorusuna **Reload Window** de. Yeniden yükleme, o penceredeki çalışan bir Claude Code konuşmasını keser, bu yüzden önce sorulur. (Çalışmaya devam edip sonra kendin yüklemek için **Later**'ı seç.)

**4. Bir kez giriş yap.** Claude Code panelinde `/login` yaz ve `is` için kullanmak istediğin hesapla giriş yap. Bunu yalnızca ilk seferde yaparsın, giriş o hesabın kendi klasöründe saklanır.

**5. İstediğin zaman geçiş yap.** Durum çubuğundaki hesap adına tıkla, listeden bir hesap seç (aktif olanın yanında tik vardır, hesap giriş yaptıysa e-posta adresi de görünür) ve pencereyi yeniden yükle. Hiçbir hesaptan çıkmış olmazsın.

**6. Her şeyin sağlıklı olduğunu kontrol et.** **Multiseat: Check Setup (Doctor)** komutunu çalıştır. Rapor *Multiseat* çıktı panelinde görünür, her şey yolundaysa *no problems found* der.

Komut Paleti'ndeki diğer komutlar: **Multiseat: Change Session Sharing for an Account** ve **Multiseat: Switch Account in All Profiles and Editors** (birden fazla profil ya da Cursor gibi editörler için).

> VS Code profilleri ayarları birbirleriyle paylaşmaz, bu yüzden Multiseat içinde bulunduğun profili günceller. Birden fazla profil kullanıyorsan ya her birinde geçiş yap ya da *Switch Account in All Profiles and Editors* komutunu kullan.

## Terminalden aynısı

```text
$ multiseat add is
Added "is" -> ~/.claude-is  [sessions: shared]
Next: multiseat use is, reload the VS Code window, then run /login in Claude Code.

$ multiseat list
* default        ~/.claude     you@example.com
  is             ~/.claude-is  [sessions: shared]

$ multiseat use is
updated       Code / global
Active account: is
Now reload VS Code: Cmd/Ctrl+Shift+P -> Developer: Reload Window

$ multiseat status
Active account: is
  Code / global: is

$ multiseat doctor
ok    Registry OK (1 account(s)): ~/.config/claude-multiseat/accounts.json
ok    Editors: Code
ok    All settings files agree on the active account
ok    No problems found

$ multiseat use default        # ilk hesabına dön, hâlâ giriş yapmış durumdasın
```

VS Code'a dokunmadan terminalde Claude Code'u bir hesapla çalıştırmak için: `multiseat run is`, ya da `eval "$(multiseat env is)"` yazıp ardından `claude`.

## Hızlı başvuru

```sh
multiseat add is                # ~/.claude-is klasörünü açar (oturumlar varsayılan hesapla ortak)
multiseat use is                # VS Code'u bu hesaba yönlendirir (sonra pencereyi yeniden yükle, bir kez /login)
multiseat use default           # ilk hesabına dön
```

## Oturumlar: ortak mı, ayrı mı?

| Mod | Anlamı |
|---|---|
| `shared` (varsayılan) | Hesap, varsayılan hesabın `projects/` (konuşmalar **ve proje hafızası**) ve `file-history/` klasörlerini kullanır. Bir hesapta başlattığın konuşma diğerinde de görünür. |
| `isolated` | Hesap kendi özel geçmişini tutar. |

```sh
multiseat sessions is isolated           # bağlantıyı kaldırır; ortak veri silinmez
multiseat sessions is isolated --copy    # ...ve mevcut geçmişin bir kopyasıyla başlar
multiseat sessions is shared             # hesabın kendi geçmişini ortak klasöre birleştirir
```

`shared` yaparken hiçbir dosyanın üzerine yazılmaz: aynı dosya iki yerde varsa seninki yerinde kalır, çakışan kopya yanında saklanır. İşlemden önce o hesabı kullanan Claude Code pencerelerini kapat ve aynı konuşmayı iki hesaptan aynı anda sürdürme.

## Güvenlik

Giriş bilgileri (Keychain / `.credentials.json`) hiçbir zaman okunmaz, kopyalanmaz, yedeklenmez, paylaşılmaz veya loglanmaz. Ağ erişimi ve telemetri yoktur. Ayrıntılar: [SECURITY.md](SECURITY.md), [tehdit modeli](docs/THREAT-MODEL.md).

## Sorumlu kullanım

Multiseat'i yalnızca kullanma hakkın olan hesaplarla kullan. Meşru olarak birden fazla hesabı olanlar için (ör. iş ve kişisel) bir kolaylıktır. Tek aboneliği başkalarıyla paylaşmak veya kullanım limitlerini aşmak için bir yol değildir; lütfen [Anthropic'in şartlarına](https://www.anthropic.com/legal) uy.

Lisans: [Apache-2.0](LICENSE). Tüm komutlar için [README.md](README.md).
