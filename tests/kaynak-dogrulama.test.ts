/**
 * K2'nin toplayıcı yolu ve akış adresinin gerçek dosya/satırı.
 * tests/yetki.test.ts içindeki olgu_oner K2 testinin yanında durur.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { olguAra, olguOku } from "../src/arama.js";
import { olguDosyaMetni, parseOlguDosya } from "../src/dosya.js";
import { gunFarki } from "../src/sema.js";
import { durum, tazelik } from "../src/tarayici.js";
import { akisAdresiCoz, kemiklesmeTaslagi, toplayiciCalistir } from "../src/toplayici.js";
import type { AkisOlay } from "../src/akis.js";
import { GOVDE, meta, tempKok, temizle } from "./helpers.js";

const kokler: string[] = [];
afterEach(() => {
  while (kokler.length) temizle(kokler.pop()!);
});

function olaySatiri(o: Record<string, unknown>): string {
  return JSON.stringify(o);
}

interface YazilamayanBeklenen {
  ajan: string;
  is: string;
  ts: string;
  dosya?: string;
  satir?: number;
  neden: string;
}

function yazilamayanlar(s: { yazilamayan: YazilamayanBeklenen[] }): YazilamayanBeklenen[] {
  return s.yazilamayan;
}

function oneriDosyalari(kasa: string): string[] {
  const dir = join(kasa, "_oneriler");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
}

function taslakOku(kasa: string) {
  const dir = join(kasa, "_oneriler");
  return oneriDosyalari(kasa).map((f) =>
    parseOlguDosya(readFileSync(join(dir, f), "utf8"), f),
  );
}

/** Akış okuyucusunun fiziksel satırı: sonda newline hayalet satır sayılmaz. */
function fizikselSatir(metin: string, satir: number): string {
  const satirlar = metin.split(/\r?\n/);
  if (satirlar.length > 0 && satirlar[satirlar.length - 1] === "" && /\r?\n$/.test(metin)) {
    satirlar.pop();
  }
  return satirlar[satir - 1] ?? "";
}

function akisKoku(): { root: string; akis: string; kasa: string; kayit: string } {
  const root = tempKok();
  kokler.push(root);
  const akis = join(root, "akis");
  mkdirSync(akis, { recursive: true });
  return { root, akis, kasa: join(root, "kasa"), kayit: join(root, "kayit") };
}

describe("toplayıcı kaynağı — dosya, satır, doğrulanma", () => {
  it("iki günün olayı kendi dosyasına ve fiziksel satırına işaret eder", () => {
    // Dosya adı olayın günü değil. Arada başka ajan, boş satır ve bozuk satır
    // var; adres süzülmüş sıra ya da #0 olamaz. Olay gövdesindeki dosya/satır
    // alanı da adres olamaz — onu yazan telemetri, okuyan değil.
    const root = tempKok();
    kokler.push(root);
    const akis = join(root, "akis");
    const kasa = join(root, "kasa");
    const kayit = join(root, "kayit");
    mkdirSync(akis, { recursive: true });

    const adiUyusmuyor = [
      olaySatiri({
        v: 1,
        ts: "2026-01-01T00:00:00.000Z",
        ajan: "baska@ajan",
        is: "baska",
        eylem: "okuma",
        durum: "bitti",
        dosya: "sahte.jsonl",
        satir: 1,
      }),
      "",
      "{bu bozuk",
      olaySatiri({
        v: 1,
        ts: "2026-03-02T10:00:00.000Z",
        ajan: "olcer@t",
        is: "iki-gun",
        eylem: "yazma",
        durum: "basladi",
        not: "basladi",
        dosya: "sahte.jsonl",
        satir: 1,
      }),
    ].join("\n") + "\n";

    const gunDosyasiDegil = [
      olaySatiri({
        v: 1,
        ts: "2026-02-02T00:00:00.000Z",
        ajan: "baska@ajan",
        is: "baska-2",
        eylem: "okuma",
        durum: "suruyor",
      }),
      "",
      "not-json",
      "",
      olaySatiri({
        v: 1,
        ts: "2026-06-18T15:30:00.000Z",
        ajan: "olcer@t",
        is: "iki-gun",
        eylem: "karar",
        durum: "bitti",
        not: "bitti",
        guven: 0.7,
        dosya: "sahte.jsonl",
        satir: 99,
      }),
    ].join("\n") + "\n";

    writeFileSync(join(akis, "adi-uyusmuyor.jsonl"), adiUyusmuyor, "utf8");
    writeFileSync(join(akis, "2026-11-11.jsonl"), gunDosyasiDegil, "utf8");

    const s = toplayiciCalistir({
      akisKok: akis,
      kasaKok: kasa,
      kayitKok: kayit,
    });
    expect(s.olaySayisi).toBe(4);
    expect(s.atlanan).toBe(2);

    const dir = join(kasa, "_oneriler");
    const taslaklar = readdirSync(dir)
      .filter((f) => f.endsWith(".md"))
      .map((f) => parseOlguDosya(readFileSync(join(dir, f), "utf8"), f));
    const bizim = taslaklar.find((o) => o.meta.yazan === "olcer@t");
    expect(bizim).toBeTruthy();
    expect(bizim!.meta.dogrulandi).toBeNull();
    expect(bizim!.meta.kaynak.map((k) => k.isaret)).toEqual([
      "akis://2026-11-11.jsonl#5",
      "akis://adi-uyusmuyor.jsonl#4",
    ]);
    expect(bizim!.meta.kaynak.map((k) => k.alindi)).toEqual([
      "2026-06-18",
      "2026-03-02",
    ]);
    expect(bizim!.meta.kaynak.every((k) => k.tur === "olcum")).toBe(true);
    expect(JSON.stringify(bizim!.meta.kaynak)).not.toContain("sahte.jsonl");
    expect(JSON.stringify(bizim!.meta.kaynak)).not.toMatch(/#0\b/);
    expect(JSON.stringify(bizim!.meta.kaynak)).not.toContain("2026-06-18.jsonl");

    const halka = readFileSync(s.kayitYolu, "utf8");
    expect(halka).not.toContain("adi-uyusmuyor.jsonl");
    expect(halka).not.toContain("2026-11-11.jsonl");
    expect(halka).not.toContain("akis://");
    expect(halka).toContain("sahte.jsonl");
    for (const satir of halka.split(/\r?\n/)) {
      if (!satir.trim()) continue;
      const o = JSON.parse(satir) as Record<string, unknown>;
      expect(o).not.toHaveProperty("konum");
    }
  });

  it("konumu olmayan olay icin dosya veya satir uydurmaz", () => {
    const bitti = {
      v: 1 as const,
      ts: "2026-06-18T00:00:00.000Z",
      ajan: "a",
      is: "i",
      eylem: "yazma" as const,
      durum: "bitti" as const,
    } satisfies AkisOlay;
    const olgu = kemiklesmeTaslagi(bitti, [bitti]);
    expect(olgu.meta.dogrulandi).toBeNull();
    expect(olgu.meta.kaynak).toEqual([]);
  });

  it("eski kasadaki tarihli taslak ve kabul edilmis olgu ayni okunur", () => {
    const root = tempKok();
    kokler.push(root);
    const kasa = join(root, "kasa");
    const akis = join(root, "akis");
    const kayit = join(root, "kayit");
    mkdirSync(akis, { recursive: true });

    const taslakMeta = meta({
      uid: "01OLDTASLAK00000000000000",
      konu: "olcum.eski.taslak",
      baslik: "Eski taslak tarihli dogrulandi",
      yazan: "toplayici@eski",
      dogrulandi: "2026-02-02",
      tarih: "2026-02-02T18:00:00.000Z",
      raf_omru: "180g",
      tur: "olgu",
      kaynak: [
        {
          tur: "olcum",
          isaret: "akis://2026-02-02.jsonl#1",
          alindi: "2026-02-02",
        },
      ],
      durum_notu: "toplayıcı kemikleşme taslağı — onay bekliyor",
    });
    const kabulMeta = meta({
      uid: "01OLDKABUL000000000000000",
      konu: "olcum.eski.kabul",
      baslik: "Kabul edilmis eski olgu",
      yazan: "owner",
      dogrulandi: "2026-01-15",
      tarih: "2026-01-15T12:00:00.000Z",
      raf_omru: "180g",
      tur: "olgu",
      kaynak: [
        {
          tur: "olcum",
          isaret: "akis://2026-01-15.jsonl#2",
          alindi: "2026-01-15",
        },
      ],
    });
    const taslakMetin = olguDosyaMetni({ meta: taslakMeta, govde: GOVDE });
    const kabulMetin = olguDosyaMetni({ meta: kabulMeta, govde: GOVDE });
    const taslakYol = join(kasa, "_oneriler", "eski-taslak.md");
    const kabulYol = join(kasa, "kurum", "eski-olgu.md");
    mkdirSync(join(kasa, "_oneriler"), { recursive: true });
    mkdirSync(join(kasa, "kurum"), { recursive: true });
    writeFileSync(taslakYol, taslakMetin, "utf8");
    writeFileSync(kabulYol, kabulMetin, "utf8");

    const okunan = olguOku(kabulMeta.uid, kasa);
    expect(okunan.olgu?.meta.dogrulandi).toBe("2026-01-15");
    expect(okunan.olgu?.meta.kaynak[0]?.isaret).toBe("akis://2026-01-15.jsonl#2");
    const beklenenDurum = durum(okunan.olgu!, [okunan.olgu!]);
    expect(okunan.durum).toBe(beklenenDurum.durum);
    expect(okunan.durum).not.toBe("yok");
    expect(gunFarki(okunan.olgu!.meta.dogrulandi)).toBe(gunFarki("2026-01-15"));

    const arama = olguAra("Kabul", { kasaKok: kasa });
    expect(arama.sonuclar.map((s) => s.uid)).toEqual([kabulMeta.uid]);
    expect(arama.sonuclar[0]!.dogrulandi).toBe("2026-01-15");
    expect(arama.sonuclar[0]!.tazelik).toBe(tazelik(okunan.olgu!));
    expect(arama.sonuclar[0]!.tazelik).not.toBeNull();
    expect(arama.sonuclar[0]!.kaynak[0]?.isaret).toBe("akis://2026-01-15.jsonl#2");

    const taslakArama = olguAra("taslak tarihli", { kasaKok: kasa });
    expect(taslakArama.sonuclar).toEqual([]);
    const taslakOkuma = olguOku(taslakMeta.uid, kasa);
    expect(taslakOkuma.olgu).toBeNull();
    expect(taslakOkuma.durum).toBe("yok");

    const dosyadan = parseOlguDosya(readFileSync(taslakYol, "utf8"), taslakYol);
    expect(dosyadan.meta.dogrulandi).toBe("2026-02-02");
    expect(dosyadan.meta.kaynak[0]?.isaret).toBe("akis://2026-02-02.jsonl#1");
    expect(durum(dosyadan, [dosyadan]).neden).not.toBe("dogrulandi bilinmiyor");

    toplayiciCalistir({
      akisKok: akis,
      kasaKok: kasa,
      kayitKok: kayit,
    });
    expect(readFileSync(taslakYol, "utf8")).toBe(taslakMetin);
    expect(readFileSync(kabulYol, "utf8")).toBe(kabulMetin);
  });

  it("tek olay, dosya adında boşluk: taslak kodlu adres taşır ve aynı satıra çözülür", () => {
    const { akis, kasa, kayit } = akisKoku();
    const govde =
      [
        "",
        "{bu bozuk",
        olaySatiri({
          v: 1,
          ts: "2026-05-05T12:00:00.000Z",
          ajan: "olcer@t",
          is: "bosluk-is",
          eylem: "yazma",
          durum: "bitti",
          not: "tek",
        }),
      ].join("\n") + "\n";
    writeFileSync(join(akis, "eski gun.jsonl"), govde, "utf8");

    const s = toplayiciCalistir({ akisKok: akis, kasaKok: kasa, kayitKok: kayit });
    expect(s.olaySayisi).toBe(1);
    const taslak = taslakOku(kasa);
    expect(taslak).toHaveLength(1);
    expect(taslak[0]!.meta.dogrulandi).toBeNull();
    expect(taslak[0]!.meta.kaynak).toEqual([
      {
        tur: "olcum",
        isaret: "akis://eski%20gun.jsonl#3",
        alindi: "2026-05-05",
      },
    ]);

    const coz = akisAdresiCoz(taslak[0]!.meta.kaynak[0]!.isaret);
    expect(coz).toEqual({ dosya: "eski gun.jsonl", satir: 3 });
    const satir = fizikselSatir(readFileSync(join(akis, coz!.dosya), "utf8"), coz!.satir);
    expect(JSON.parse(satir).is).toBe("bosluk-is");
    expect(s.oneriler).toHaveLength(1);
    expect(yazilamayanlar(s)).toEqual([]);

    const halka = readFileSync(s.kayitYolu, "utf8");
    expect(halka).not.toContain("akis://");
    expect(halka).not.toContain("eski%20gun");
  });

  it("tek olay, beklenmeyen zaman damgası: taslak yazılır ve olay kaynakta kalır", () => {
    const { akis, kasa, kayit } = akisKoku();
    writeFileSync(
      join(akis, "bicim.jsonl"),
      olaySatiri({
        v: 1,
        ts: "18.06.2026T15:30:00",
        ajan: "olcer@t",
        is: "bicim-is",
        eylem: "yazma",
        durum: "bitti",
        not: "tek",
      }) + "\n",
      "utf8",
    );

    const s = toplayiciCalistir({ akisKok: akis, kasaKok: kasa, kayitKok: kayit });
    const taslak = taslakOku(kasa);
    expect(taslak).toHaveLength(1);
    expect(taslak[0]!.meta.dogrulandi).toBeNull();
    expect(taslak[0]!.meta.kaynak).toEqual([
      {
        tur: "olcum",
        isaret: "akis://bicim.jsonl#1",
        alindi: "18.06.2026T15:30:00",
      },
    ]);
    expect(taslak[0]!.meta.kaynak[0]!.alindi).not.toBe(
      new Date().toISOString().slice(0, 10),
    );
    expect(akisAdresiCoz(taslak[0]!.meta.kaynak[0]!.isaret)).toEqual({
      dosya: "bicim.jsonl",
      satir: 1,
    });
    expect(s.oneriler).toHaveLength(1);
    expect(yazilamayanlar(s)).toEqual([]);
  });

  it("adresi kurulamayan tek olayın taslağı yazılmaz; koşu olayı ve nedeni bildirir", () => {
    const { akis, kasa, kayit } = akisKoku();
    writeFileSync(
      join(akis, "eski..gun.jsonl"),
      olaySatiri({
        v: 1,
        ts: "2026-04-01T00:00:00.000Z",
        ajan: "olcer@t",
        is: "kacis-is",
        eylem: "yazma",
        durum: "bitti",
        not: "tek",
      }) + "\n",
      "utf8",
    );

    const s = toplayiciCalistir({ akisKok: akis, kasaKok: kasa, kayitKok: kayit });
    expect(s.olaySayisi).toBe(1);
    expect({
      oneriler: s.oneriler,
      yazilamayan: yazilamayanlar(s),
    }).toEqual({
      oneriler: [],
      yazilamayan: [
        {
          ajan: "olcer@t",
          is: "kacis-is",
          ts: "2026-04-01T00:00:00.000Z",
          dosya: "eski..gun.jsonl",
          satir: 1,
          neden: "dosya adı adrese konamıyor",
        },
      ],
    });
    expect(oneriDosyalari(kasa)).toEqual([]);
  });

  it("katkı veren olaylardan biri adreslenemezse taslak kısmi kaynakla yazılmaz", () => {
    const { akis, kasa, kayit } = akisKoku();
    writeFileSync(
      join(akis, "eski gun.jsonl"),
      olaySatiri({
        v: 1,
        ts: "2026-03-03T00:00:00.000Z",
        ajan: "olcer@t",
        is: "karisik",
        eylem: "yazma",
        durum: "basladi",
      }) + "\n",
      "utf8",
    );
    writeFileSync(
      join(akis, "eski..gun.jsonl"),
      olaySatiri({
        v: 1,
        ts: "2026-03-04T00:00:00.000Z",
        ajan: "olcer@t",
        is: "karisik",
        eylem: "karar",
        durum: "bitti",
      }) + "\n",
      "utf8",
    );

    const s = toplayiciCalistir({ akisKok: akis, kasaKok: kasa, kayitKok: kayit });
    expect(s.olaySayisi).toBe(2);
    expect(s.oneriler).toEqual([]);
    expect(oneriDosyalari(kasa)).toEqual([]);
    expect(yazilamayanlar(s)).toEqual([
      {
        ajan: "olcer@t",
        is: "karisik",
        ts: "2026-03-04T00:00:00.000Z",
        dosya: "eski..gun.jsonl",
        satir: 1,
        neden: "dosya adı adrese konamıyor",
      },
    ]);
  });

  it("diyez ve yüzde olduğu gibi taşınamaz; kodlu adres aynı dosyaya çözülür", () => {
    const { akis, kasa, kayit } = akisKoku();
    writeFileSync(
      join(akis, "eski#gun.jsonl"),
      olaySatiri({
        v: 1,
        ts: "2026-07-01T00:00:00.000Z",
        ajan: "olcer@t",
        is: "diyez-is",
        eylem: "yazma",
        durum: "bitti",
      }) + "\n",
      "utf8",
    );
    writeFileSync(
      join(akis, "yuzde%20.jsonl"),
      olaySatiri({
        v: 1,
        ts: "2026-08-08T00:00:00.000Z",
        ajan: "yuzde@t",
        is: "yuzde-is",
        eylem: "yazma",
        durum: "bitti",
      }) + "\n",
      "utf8",
    );

    const s = toplayiciCalistir({ akisKok: akis, kasaKok: kasa, kayitKok: kayit });
    const taslak = taslakOku(kasa);
    const diyez = taslak.find((o) => o.meta.yazan === "olcer@t");
    const yuzde = taslak.find((o) => o.meta.yazan === "yuzde@t");
    expect(diyez!.meta.kaynak).toEqual([
      { tur: "olcum", isaret: "akis://eski%23gun.jsonl#1", alindi: "2026-07-01" },
    ]);
    expect(yuzde!.meta.kaynak).toEqual([
      { tur: "olcum", isaret: "akis://yuzde%2520.jsonl#1", alindi: "2026-08-08" },
    ]);

    const diyezCoz = akisAdresiCoz(diyez!.meta.kaynak[0]!.isaret);
    expect(diyezCoz).toEqual({ dosya: "eski#gun.jsonl", satir: 1 });
    expect(JSON.parse(fizikselSatir(readFileSync(join(akis, diyezCoz!.dosya), "utf8"), 1)).is).toBe(
      "diyez-is",
    );
    const yuzdeCoz = akisAdresiCoz(yuzde!.meta.kaynak[0]!.isaret);
    expect(yuzdeCoz).toEqual({ dosya: "yuzde%20.jsonl", satir: 1 });
    expect(JSON.parse(fizikselSatir(readFileSync(join(akis, yuzdeCoz!.dosya), "utf8"), 1)).is).toBe(
      "yuzde-is",
    );
    expect(s.oneriler).toHaveLength(2);
    expect(yazilamayanlar(s)).toEqual([]);
  });

  it("çözücü kanonik kodu açar; ham boşluğu, kaçışı ve kanonik olmayan kodu reddeder", () => {
    expect(akisAdresiCoz("akis://2026-11-11.jsonl#5")).toEqual({
      dosya: "2026-11-11.jsonl",
      satir: 5,
    });
    expect(akisAdresiCoz("akis://100%.jsonl#1")).toEqual({
      dosya: "100%.jsonl",
      satir: 1,
    });
    expect(akisAdresiCoz("akis://eski%20gun.jsonl#4")).toEqual({
      dosya: "eski gun.jsonl",
      satir: 4,
    });
    expect(akisAdresiCoz("akis://eski%2520gun.jsonl#2")).toEqual({
      dosya: "eski%20gun.jsonl",
      satir: 2,
    });
    expect(akisAdresiCoz("akis://eski%23gun.jsonl#1")).toEqual({
      dosya: "eski#gun.jsonl",
      satir: 1,
    });
    expect(akisAdresiCoz("akis://eski gun.jsonl#4")).toBeNull();
    expect(akisAdresiCoz("akis://eski%20%67un.jsonl#1")).toBeNull();
    expect(akisAdresiCoz("akis://..%2Fsecret.jsonl#1")).toBeNull();
    expect(akisAdresiCoz("akis://%2e%2e%2fsecret.jsonl#1")).toBeNull();
    expect(akisAdresiCoz("akis://%2E%2E%2Fsecret.jsonl#1")).toBeNull();
    expect(akisAdresiCoz("akis://foo%2Fbar.jsonl#1")).toBeNull();
    expect(akisAdresiCoz("akis://foo.jsonl#0")).toBeNull();
    expect(akisAdresiCoz("akis://foo.jsonl#01")).toBeNull();
    expect(akisAdresiCoz("akis://foo.jsonl#-1")).toBeNull();
  });
});
