import { describe, expect, it } from "vitest";
import { createTranslator, normalizeLocale, supportedLocales, translationCatalogs } from "./i18n";

const placeholders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

describe("i18n", () => {
  it("normalizes supported locales and falls back to en-US", () => {
    expect(normalizeLocale("pt_br")).toBe("pt-BR");
    expect(normalizeLocale("ES-sp")).toBe("es-ES");
    expect(normalizeLocale("fr-FR")).toBe("en-US");
  });

  it("translates every key in every non-English locale with matching placeholders", () => {
    const english = translationCatalogs.dictionaries["en-US"];
    for (const locale of ["pt-BR", "es-ES"] as const) {
      const overrides = translationCatalogs.overrides[locale];
      const missing = Object.keys(english).filter(key => !(key in overrides));
      expect(missing, `${locale} is missing translations`).toEqual([]);
      for (const [key, value] of Object.entries(english)) {
        expect(placeholders(overrides[key as keyof typeof english]!), `${locale} ${key}`).toEqual(placeholders(value));
      }
    }
  });

  it("provides translated and interpolated cabinet strings for every locale", () => {
    for (const locale of supportedLocales) {
      const { t } = createTranslator(locale);
      expect(t("status.loadingSong", { title: "Song" })).toContain("Song");
      expect(t("library.title").trim()).not.toBe("");
      expect(t("remotePanel.heading").trim()).not.toBe("");
    }
    expect(createTranslator("pt-BR").t("library.title")).toBe("Escolha um disco");
    expect(createTranslator("es-ES").t("library.title")).toBe("Elige un disco");
  });
});
