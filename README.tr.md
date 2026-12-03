# Multiseat for Claude Code (Türkçe)

**Birden fazla Claude Code hesabı arasında, oturumu kapatmadan geçiş yap: VS Code'da ve terminalde.**

> **Resmî değildir.** Bu proje Anthropic ile bağlantılı değildir, onun tarafından onaylanmamış veya desteklenmemiştir. "Claude" ve "Claude Code" Anthropic, PBC'nin ticari markalarıdır.

Her hesap kendi klasöründe kendi oturumunu tutar; bu yüzden geçiş yapmak seni hiçbir hesaptan çıkarmaz. Konuşma geçmişini hesaplar arasında **ortak** da tutabilirsin, **ayrı** da; her hesap için sen seçersin.

## Kurulum

```sh
npm install -g multiseat-for-claude-code
```

VS Code eklentisi için yayın sayfasındaki `.vsix` dosyasını kur (*Eklentiler → … → VSIX'ten Yükle*). İlk sürüm yayınlanana kadar kaynaktan derle (bkz. [CONTRIBUTING.md](CONTRIBUTING.md)).

## Hızlı başlangıç

```sh
multiseat add is                # ~/.claude-is klasörünü açar (oturumlar varsayılan hesapla ortak)
multiseat use is                # VS Code'u bu hesaba yönlendirir
# VS Code: Cmd/Ctrl+Shift+P -> "Developer: Reload Window", sonra Claude Code'da bir kez /login yap
multiseat use default           # ilk hesabına dön; hâlâ giriş yapmış durumdasın
```

VS Code'da alt çubuktaki hesap adına tıklamak yeterli. Pencereyi yeniden yüklemek çalışan bir Claude Code oturumunu keseceği için eklenti önce sorar.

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
