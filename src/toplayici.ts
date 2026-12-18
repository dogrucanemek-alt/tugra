import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { akisKonumu, akisOku, type AkisKonum, type AkisOlay } from "./akis.js";
import { olguDosyaMetni } from "./dosya.js";
import { konuBelirleFromGirdi } from "./konu.js";
import {
  slugify,
  varsayilanRafOmru,
  type Kaynak,
  type Olgu,
  type OlguMeta,
  type Tur,
} from "./sema.js";
import { ulid } from "./ulid.js";
import {
  varsayilanAkis,
  varsayilanKasa,
  varsayilanKayit,
} from "./yollar.js";

export interface AnlikAjan {
  ajan: string;
  is: string;
  eylem: string;
  durum: string;
  dunya?: string;
  dokundu?: string[];
  ts: string;
  not?: string;
}

export interface Yakinlik {
  dosya: string;
  ajanlar: string[];
  isler: string[];
}

/** Taslağa giren bir olaya adres kurulamadı. `neden` sabittir; dosya adı oraya yazılmaz. */
export type AdresNedeni = "konum yok" | "dosya adı adrese konamıyor";

export interface YazilamayanOlay {
  ajan: string;
  is: string;
  ts: string;
  /** Akış dizinindeki dosya adı. Kontrol karakteri varsa alan yoktur. */
  dosya?: string;
  satir?: number;
  neden: AdresNedeni;
}

export interface ToplayiciSonuc {
  anlik: AnlikAjan[];
  yakinlik: Yakinlik[];
  oneriler: string[];
  /**
   * Yazılmayan taslaklar. Boş dizi: ya taslak yoktu ya da hepsinin her olayı
   * adreslendi. Kısmi kaynak listesiyle taslak yazılmaz.
   */
  yazilamayan: YazilamayanOlay[];
  kayitYolu: string;
  olaySayisi: number;
  atlanan: number;
}

function isAnahtari(o: AkisOlay): string {
  return `${o.ajan}::${o.is}`;
}

/** Hangi ajan canlı / ne yapıyor */
export function anlikDurum(olaylar: AkisOlay[]): AnlikAjan[] {
  const son = new Map<string, AkisOlay>();
  for (const o of olaylar) {
    son.set(isAnahtari(o), o);
  }
  return [...son.values()]
    .filter((o) => o.durum === "basladi" || o.durum === "suruyor")
    .sort((a, b) => b.ts.localeCompare(a.ts))
    .map((o) => ({
      ajan: o.ajan,
      is: o.is,
      eylem: o.eylem,
      durum: o.durum,
      dunya: o.dunya,
      dokundu: o.dokundu,
      ts: o.ts,
      not: o.not,
    }));
}

/** Aynı dosyaya dokunan ajanlar */
export function yakinlikHesapla(olaylar: AkisOlay[]): Yakinlik[] {
  const map = new Map<string, { ajanlar: Set<string>; isler: Set<string> }>();
  for (const o of olaylar) {
    for (const d of o.dokundu ?? []) {
      const g = map.get(d) ?? { ajanlar: new Set(), isler: new Set() };
      g.ajanlar.add(o.ajan);
      g.isler.add(o.is);
      map.set(d, g);
    }
  }
  return [...map.entries()]
    .filter(([, g]) => g.ajanlar.size >= 2)
    .map(([dosya, g]) => ({
      dosya,
      ajanlar: [...g.ajanlar].sort(),
      isler: [...g.isler].sort(),
    }))
    .sort((a, b) => b.ajanlar.length - a.ajanlar.length);
}

function isOlaylari(olaylar: AkisOlay[], is: string, ajan?: string): AkisOlay[] {
  return olaylar.filter(
    (o) => o.is === is && (ajan ? o.ajan === ajan : true),
  );
}

const DOSYA_UST = 180;
const ALINDI_HAM_UST = 200;
const AKIS_ON_EK = "akis://";

/**
 * Adres `akis://<dosya>#<fizikselSatır>`. Dosya ve satır olayın gövdesinden
 * değil, akisOku'nun bağladığı konumdandır. `#0` ve süzülmüş sıra yok.
 *
 * Kodlama: UTF-8 yüzde-kodlaması, `encodeURIComponent`. Dosya adı olduğu gibi
 * yazılır yalnız tek taban adıysa, `.jsonl` ise, `..` / ayırıcı / kontrol
 * karakteri / boşluk / `#` içermiyorsa ve `%` yoksa. Diğer güvenli adlar
 * kodlanır.
 *
 * Neden: `#` satır ayırıcıdır, boşluk tek parça değildir, `%` kaçışın
 * kendisidir. `%` literal kalırsa `eski gun.jsonl` (`%20`) ile adı
 * `eski%20gun.jsonl` olan dosya aynı yazıma düşer; yüzde `%25` olur.
 * Okur bir kez çözer ve yalnız kanonik yazımı (`encodeURIComponent` ile aynı,
 * onaltılık büyük harf) kabul eder. Çözülen ad `..`, ayırıcı veya kontrol
 * karakteri taşıyorsa reddedilir; adres akış dizininin dışına çıkamaz.
 * `%` içermeyen eski adresler (`akis://2026-11-11.jsonl#5`) aynen çözülür.
 * Kaçışı tamamlanmayan eski bir ad (`100%.jsonl`) literal kalır.
 */
function ayiriciVar(ad: string): boolean {
  return ad.includes("/") || ad.includes("\\") || basename(ad) !== ad;
}

function kontrolVar(ad: string): boolean {
  return /[\u0000-\u001F\u007F]/.test(ad);
}

/** Çözülen gerçek ad. Boşluk, `#` ve `%` serbest; dizin kaçışı değil. */
function dosyaAdreslenebilir(ad: string): boolean {
  if (ad.length < 1 || ad.length > DOSYA_UST) return false;
  if (ayiriciVar(ad)) return false;
  if (!ad.endsWith(".jsonl")) return false;
  if (ad.includes("..")) return false;
  if (kontrolVar(ad)) return false;
  return true;
}

/** Eski kural: boşluk ve `#` da yok. `%` durabilir; eski taslaklar öyle yazıldı. */
function dosyaHamGuvenli(ad: string): boolean {
  return dosyaAdreslenebilir(ad) && !/[\s#]/.test(ad);
}

function dosyaOlduguGibi(ad: string): boolean {
  return dosyaHamGuvenli(ad) && !ad.includes("%");
}

function akisAdresiYaz(dosya: string, satir: number): string | null {
  if (!Number.isSafeInteger(satir) || satir < 1) return null;
  if (dosyaOlduguGibi(dosya)) return `${AKIS_ON_EK}${dosya}#${satir}`;
  if (!dosyaAdreslenebilir(dosya)) return null;
  let kod: string;
  try {
    kod = encodeURIComponent(dosya);
  } catch {
    return null;
  }
  if (kod.length < 1 || kod.includes("#") || kod.includes("/")) return null;
  return `${AKIS_ON_EK}${kod}#${satir}`;
}

/** `akis://` adresini dosya adı ve fiziksel satıra çözer. Açmaz; ad bir taban adıdır. */
export function akisAdresiCoz(isaret: string): AkisKonum | null {
  if (typeof isaret !== "string" || !isaret.startsWith(AKIS_ON_EK)) return null;
  const govde = isaret.slice(AKIS_ON_EK.length);
  const kati = govde.lastIndexOf("#");
  if (kati <= 0) return null;
  const ham = govde.slice(0, kati);
  const satirMetin = govde.slice(kati + 1);
  if (!/^[1-9]\d*$/.test(satirMetin)) return null;
  const satir = Number(satirMetin);
  if (!Number.isSafeInteger(satir) || String(satir) !== satirMetin) return null;

  if (!ham.includes("%")) {
    return dosyaHamGuvenli(ham) ? { dosya: ham, satir } : null;
  }

  let dosya: string;
  try {
    dosya = decodeURIComponent(ham);
  } catch {
    return dosyaHamGuvenli(ham) ? { dosya: ham, satir } : null;
  }
  let kanonik: string;
  try {
    kanonik = encodeURIComponent(dosya);
  } catch {
    return null;
  }
  if (kanonik !== ham || !dosyaAdreslenebilir(dosya)) return null;
  return { dosya, satir };
}

/**
 * İlk 10 karakter YYYY-MM-DD ise alınan gündür. Değilse olay kaynaktan
 * düşmez: damganın kendisi yazılır (kontrol karakteri ayıklanır, en çok 200).
 * Gün uydurulmaz; bugünün tarihi "alındı" diye konmaz.
 */
function alindiAl(ts: string): string {
  const gun = ts.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(gun)) return gun;
  return ts.replace(/[\u0000-\u001F\u007F]/g, "").slice(0, ALINDI_HAM_UST);
}

function olayBildirimi(
  o: AkisOlay,
  konum: AkisKonum | undefined,
  neden: AdresNedeni,
): YazilamayanOlay {
  const bildirim: YazilamayanOlay = {
    ajan: o.ajan,
    is: o.is,
    ts: o.ts,
    neden,
  };
  if (!konum) return bildirim;
  if (!/[\u0000-\u001F\u007F\u2028\u2029]/.test(konum.dosya)) {
    bildirim.dosya = konum.dosya;
  }
  if (Number.isSafeInteger(konum.satir) && konum.satir >= 1) {
    bildirim.satir = konum.satir;
  }
  return bildirim;
}

function kaynakDenemesi(o: AkisOlay): {
  kaynak: Kaynak | null;
  ret: YazilamayanOlay | null;
} {
  const konum = akisKonumu(o);
  if (!konum) {
    return { kaynak: null, ret: olayBildirimi(o, undefined, "konum yok") };
  }
  const isaret = akisAdresiYaz(konum.dosya, konum.satir);
  if (!isaret) {
    return {
      kaynak: null,
      ret: olayBildirimi(o, konum, "dosya adı adrese konamıyor"),
    };
  }
  return {
    kaynak: { tur: "olcum", isaret, alindi: alindiAl(o.ts) },
    ret: null,
  };
}

/**
 * durum:bitti → _oneriler/ taslağı.
 * Kasaya doğrudan YAZMAZ.
 */
export function kemiklesmeTaslagi(bitti: AkisOlay, tum: AkisOlay[]): Olgu {
  const ilgili = isOlaylari(tum, bitti.is, bitti.ajan);
  const kararMi = ilgili.some((o) => o.eylem === "karar");
  const tur: Tur = kararMi ? "karar" : "olgu";
  const dunya = bitti.dunya ?? "genel";
  const kapsam =
    dunya === "kurum" || !bitti.dunya
      ? ("kurum" as const)
      : ("dunya" as const);
  const baslik = [bitti.is, bitti.not].filter(Boolean).join(" — ").slice(0, 120);
  const konu = konuBelirleFromGirdi({
    description: baslik,
    dosyaAd: bitti.is,
    baslik,
    kapsam: kapsam === "kurum" ? "kurum" : "dunya",
    dunya: kapsam === "dunya" ? dunya : null,
  });

  const kaynak: Kaynak[] = [];
  for (const o of ilgili) {
    const deneme = kaynakDenemesi(o);
    if (deneme.kaynak) kaynak.push(deneme.kaynak);
  }

  const meta: OlguMeta = {
    uid: ulid(),
    tur,
    kapsam: kapsam === "kurum" ? "kurum" : "dunya",
    dunya: kapsam === "dunya" ? dunya : null,
    konu,
    baslik: baslik || bitti.is,
    sahip: "owner",
    yazan: bitti.ajan,
    tarih: bitti.ts,
    guven: typeof bitti.guven === "number" ? bitti.guven : 0.6,
    raf_omru: varsayilanRafOmru(tur, kapsam === "kurum" ? "kurum" : "dunya"),
    // K2: taslak üretmek doğrulama değildir. Tarihi yazan bir onay yolu yok;
    // olgu_oner da null yazar. Bitiş gününü buraya koymak "bugün doğrulandı" der.
    dogrulandi: null,
    kaynak,
    baglar: [],
    etki: [],
    yerine: null,
    curuten: null,
    durum_notu: "toplayıcı kemikleşme taslağı — onay bekliyor",
  };

  const govde = `${meta.baslik}

**Neden:** akışta \`durum: bitti\` — ${ilgili.length} olay kemikleşti.
**Nasıl uygulanır:** \`_oneriler/\` onayından sonra kasaya alınır.

Dokunan: ${(bitti.dokundu ?? []).join(", ") || "—"}
`;

  return { meta, govde };
}

export function oneriYaz(
  olgu: Olgu,
  kasaKok: string,
  secenek: { karantina?: boolean } = {},
): string {
  const klasor = secenek.karantina ? "_karantina" : "_oneriler";
  const dir = join(kasaKok, klasor);
  mkdirSync(dir, { recursive: true });
  const slug = slugify(olgu.meta.baslik) || olgu.meta.uid.slice(0, 8);
  const rel = `${klasor}/${slug}-${olgu.meta.uid.slice(-6)}.md`;
  writeFileSync(join(kasaKok, rel), olguDosyaMetni(olgu), "utf8");
  return rel;
}

/** Halka tampon — son maxDosya gün dosyası */
export function kayitHalka(
  olaylar: AkisOlay[],
  kayitKok: string,
  maxDosya = 14,
): string {
  mkdirSync(kayitKok, { recursive: true });
  const ad = `toplayici-${new Date().toISOString().slice(0, 10)}.jsonl`;
  const yol = join(kayitKok, ad);
  // Konum sayılmaz bir simgede durur. JSON.stringify onu halkaya yazmaz.
  const metin = olaylar.map((o) => JSON.stringify(o)).join("\n");
  appendFileSync(yol, (metin ? metin + "\n" : ""), "utf8");

  const dosyalar = readdirSync(kayitKok)
    .filter((f) => f.startsWith("toplayici-") && f.endsWith(".jsonl"))
    .sort();
  while (dosyalar.length > maxDosya) {
    const eski = dosyalar.shift()!;
    try {
      unlinkSync(join(kayitKok, eski));
    } catch {
      /* ignore */
    }
  }
  return yol;
}

export function toplayiciCalistir(secenek: {
  akisKok?: string;
  kasaKok?: string;
  kayitKok?: string;
  /** true ise bitti olaylarından öneri yazar */
  kemikles?: boolean;
} = {}): ToplayiciSonuc {
  const akisKok = secenek.akisKok ?? varsayilanAkis();
  const kasaKok = secenek.kasaKok ?? varsayilanKasa();
  const kayitKok = secenek.kayitKok ?? varsayilanKayit();
  const kemikles = secenek.kemikles !== false;

  const { olaylar, atlanan } = akisOku(akisKok);
  const anlik = anlikDurum(olaylar);
  const yakinlik = yakinlikHesapla(olaylar);
  const oneriler: string[] = [];
  const yazilamayan: YazilamayanOlay[] = [];

  if (kemikles) {
    const bitenler = olaylar.filter((o) => o.durum === "bitti");
    // aynı is+ajan için bir öneri
    const gorulen = new Set<string>();
    for (const b of bitenler) {
      const key = isAnahtari(b);
      if (gorulen.has(key)) continue;
      gorulen.add(key);
      const ilgili = isOlaylari(olaylar, b.is, b.ajan);
      const denemeler = ilgili.map((o) => kaynakDenemesi(o));
      const ret = denemeler.flatMap((d) => (d.ret ? [d.ret] : []));
      // Boş veya eksik kaynak diske yazılmaz. Kapı oneriYaz değil:
      // olgu_oner, ajan kaynak vermezse boş listeyi bilinçli yazar.
      const tam =
        ilgili.length > 0 && denemeler.every((d) => d.kaynak !== null);
      const taslak = tam ? kemiklesmeTaslagi(b, olaylar) : null;
      if (!taslak || taslak.meta.kaynak.length !== ilgili.length) {
        yazilamayan.push(
          ...(ret.length > 0
            ? ret
            : [{ ajan: b.ajan, is: b.is, ts: b.ts, neden: "konum yok" as const }]),
        );
        continue;
      }
      oneriler.push(oneriYaz(taslak, kasaKok));
    }
  }

  const kayitYolu = kayitHalka(olaylar, kayitKok);
  // anlık durum snapshot (kokpit için)
  const anlikYol = join(kayitKok, "anlik.json");
  writeFileSync(
    anlikYol,
    JSON.stringify({ ts: new Date().toISOString(), anlik, yakinlik }, null, 2),
    "utf8",
  );

  return {
    anlik,
    yakinlik,
    oneriler,
    yazilamayan,
    kayitYolu,
    olaySayisi: olaylar.length,
    atlanan,
  };
}

export function kasaIcineDustuMu(yol: string): boolean {
  return yol.includes("_oneriler") || yol.startsWith("_oneriler");
}

export function oneriKasayaDegil(yol: string, kasaKok: string): boolean {
  if (!yol.includes("_oneriler")) return false;
  const abs = join(kasaKok, yol);
  return existsSync(abs) && !yol.match(/^evrensel\/|^kurum\/|^dunya\//);
}
