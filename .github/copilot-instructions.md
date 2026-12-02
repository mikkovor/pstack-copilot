# pstack-portin ylläpito

`pstack/` on asennettava plugin, ei muokkauskohde. Muuta taitojen, agenttien ja oppaiden Copilot-sovituksia tiedostossa `scripts/sync.mjs`. Muuta ajonaikaisia apuskriptejä kansiossa `copilot/scripts/`.

Generoi plugin komennolla `node scripts/sync.mjs`. Tarkista tulos komennolla `node scripts/sync.mjs --check` ja toimita lähde sekä generoitu muutos yhdessä. Käytä `--update`-valitsinta vain, kun tarkoitus on vaihtaa `UPSTREAM`-versiota.

Työpuun siivousta tai rinnakkaisia työpuita muuttaessasi aja [Windows-putken](../azure-pipelines.yml) regressiotestit. Älä kokeile siivousta käyttäjän työpuilla.
