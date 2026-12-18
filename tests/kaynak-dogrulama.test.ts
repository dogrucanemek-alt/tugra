/**
 * K2'nin toplayıcı yolu ve akış adresinin gerçek dosya/satırı.
 * tests/yetki.test.ts içindeki olgu_oner K2 testinin yanında durur.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { olguAra, olguOku } from "../src/arama.js";
import { olguDosyaMetni, parseOlguDosya } from "../src/dosya.js";
import { gunFarki } from "../src/sema.js";
import { durum, tazelik } from "../src/tarayici.js";
import { kemiklesmeTaslagi, toplayiciCalistir } from "../src/toplayici.js";
import type { AkisOlay } from "../src/akis.js";
import { GOVDE, meta, tempKok, temizle } from "./helpers.js";

const kokler: string[] = [];
afterEach(() => {
  while (kokler.length) temizle(kokler.pop()!);
});

function olaySatiri(o: Record<string, unknown>): string {
  return JSON.stringify(o);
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
});
