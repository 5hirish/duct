# scripts/i18n

The translation tooling the app and the site share: `fill.py` fills what a
catalogue is missing, `po.py` reads and writes gettext PO, and `glossary.json`
holds the decisions a translator must not make per string. The loops that call
them are in `app/AGENTS.md` (Interface language) and `site/AGENTS.md`
(Translated pages); `make i18n` runs both.

## The glossary decides, not the model

`glossary.json` has three parts, and `fill.py` puts all three into every
prompt:

| Key | Holds | Example |
|---|---|---|
| `keep` | Names that come back verbatim, case-sensitive, in every language | Duct, Content Studio, the Duct Doctrine, Ship with AI, GA4, every vendor and connector |
| `terms` | One fixed rendering per language for a product concept, so it never gets two words | "brief" → *informe*, *Briefing*, *简报* |
| `register` | How each language addresses the reader | Spanish *tú*, never *usted*; German *du* |

## A name is `keep` when it names a product, never a common word

- **Add it to `keep` in the same change** that puts a new product, brand,
  vendor or connector name into app or site copy.
- **Leave out a common word that only sometimes names a brand** (Threads,
  Make, X): the check matches the word, not the meaning, and would reject a
  correct translation of the ordinary word.
- A term counts as kept when no ASCII letter or digit is glued to it, bar a
  trailing `'s` or `s`, so "Ductについて" and "Claritys" pass.

## Two places enforce it

1. **`fill.py` rejects a translation that drops a `keep` term** its English
   carries, retries the batch once, and leaves the entry empty on a second
   failure, so the catalogue check fails instead of shipping a half
   translation.
2. **`fill.py --check` holds every catalogue already written** to the same
   rule. It needs no API key and changes nothing; `make check-app` and
   `make check-site` run it, as do `app.yml` and `site.yml` in CI.

The fix for a `--check` failure is the translation, or the glossary when a
common word matched by accident; never an exemption in the script. The rule is
code because asking the model was not enough: "Ship with AI" shipped as
"Envía con IA", "Mit KI liefern" and "AIで出荷".
