# pstack Copilot CLI:lle

Tämä repo on GitHub Copilot CLI:lle sovitettu fork poteton [pstack-pluginista](https://github.com/cursor/plugins/tree/main/pstack). pstack on joukko taitoja ja agentteja huolelliseen ohjelmistotyöhön. Pääkomento on `/poteto-mode`.

Upstream-versio on lukittu `UPSTREAM`-tiedostoon, ja asennettava plugin on `pstack/`-kansiossa. `scripts/sync.mjs` generoi kansion, joten älä muokkaa sitä käsin.

## Erot upstreamiin

- Plugin käännetään synkronoinnin yhteydessä (`scripts/sync.mjs`) suoraan Copilot CLI -natiiviksi ilman erillistä ajonaikaista adapteritiedostoa. Cursorin työkalut, kentät, polut, mallitunnisteet (`claude-opus-5.5` + `reasoning_effort`, `gpt-6.2-sol`, `gemini-4-neon`), istuntohistoria (`session_store_sql` / `~/.copilot/session-state/`), ajastus (`/every` / `manage_schedule`), UI-testaus (Playwright / `browser-use`), paikallinen Windows-rinnakkaisuus sekä `.NET + Vue 3 + SQL Server + Azure DevOps` -vastaavuudet kirjoitetaan suoraan taitoihin, playbookeihin ja oppaisiin.
- Ristiinviitatut taidot ja periaatteet käännetään suhteellisiksi `SKILL.md`-linkeiksi, jotta agentit lukevat ne suoraan `view`-työkalulla ilman erillistä hakutaulukkoa.
- Agentit ovat Copilotin polussa `com.github.copilot/agents/*.agent.md`. Cursorin `model`- ja `is_background`-kentät on poistettu, ja `poteto-mode` / `typescript-best-practices` -taidoista on poistettu Copilotille tuntemattomat frontmatter-kentät (`icon`, `color`, `paths`). Kutsuva taito antaa agenteille tarvitun `SKILL.md`-tiedoston absoluuttisen polun, joten esikatselu ei lue toisen asennuksen ohjeita. `comment-sicko` tarkistaa myös C#/.NET- ja Vue-suppressions-kommentit.
- Cursor-, pilvi- ja bash/Bun-sidonnainen sisältö on poistettu tai korvattu:
  - Poistettu: `make-bot-ui` (Cursor Automations / Grok Bot / Tailscale), `ketchup-video` (inline-videotoisto), `scripts/watch-pr/` (Bun + GitHub CLI), `statechart/scripts/test/` (testifixtuurit), mobiilisisältö, `automations/benny`, `assets/` sekä ajonaikaiset `docs/harness/*`-adapterit.
  - Korvattu Node.js- ja Windows-apuskripteillä (`copilot/scripts/`): `worktree-audit.mjs` (korvaa `worktree-audit.sh`:n, lukee Azure DevOps- tai GitHub-PR:t ja Copilot-istunnot), `log.mjs` (korvaa `log.sh`:n) ja `statechart.cmd`.

## Asennus

Asenna GitHubista:

```powershell
copilot plugin install mikkovor/pstack-copilot:pstack
```

Päivitä myöhemmin komennolla `copilot plugin update pstack`. Aloita uusi istunto päivityksen jälkeen.

Jos kehität pluginia, voit asentaa sen paikallisesta kloonista:

```powershell
copilot plugin marketplace add .
copilot plugin install pstack@pstack-copilot
```

Paikallinen marketplace lataa pluginin suoraan kansiosta, joten uusi istunto näkee generoidut muutokset ilman päivityskomentoa.

Kokeile pluginia asentamatta repon juuressa komennolla `copilot --plugin-dir .\pstack`.

Jos `~/.copilot/skills/` sisältää samannimisiä pstack-taitoja, poista ne. Henkilökohtaiset taidot voittavat asennetun pluginin taidot, joten Copilot lataa muuten niiden Cursor-version. `node scripts/verify.mjs` kertoo, peittääkö jokin toinen kopio pluginin taitoja.

## Käyttöönotto

1. Aja `/pstack:setup-pstack` (tai `/setup-pstack`). Se kirjoittaa roolikohtaiset mallit aktiivisen profiilin tiedostoon `instructions/pstack-models.instructions.md`, jonka Copilot lataa uuteen istuntoon. Profiilin sijainnin määrää `COPILOT_HOME`; oletus on `~/.copilot`.
2. Aloita tarkkuutta vaativa tehtävä komennolla `/pstack:poteto-mode` (tai `/poteto-mode`).

Pluginin taidot toimivat aina etuliitteellä `/pstack:<taito>`, ja ilman etuliitettä (`/<taito>`) kun samannimistä taitoa ei ole muualla. Agenttien nimissä on pluginin nimi etuliitteenä, esimerkiksi `pstack:poteto-agent`.

## Päivitys upstreamista

1. Aja `node scripts/sync.mjs --update`. Komento hakee upstreamin `main`-haaran, päivittää `UPSTREAM`-tiedoston, generoi `pstack/`-kansion uudelleen Copilot-natiiviksi ja tarkistaa, ettei tiedostoihin jää kääntämättömiä Cursor-termejä.
2. Jos generaattori ilmoittaa `FAIL edit`, upstream on muuttanut tekstiä, jota muokkaustaulukko etsii. Päivitä `EDITS` tiedostossa `scripts/sync.mjs`.
3. Jos generaattori ilmoittaa `unadapted Cursor/POSIX token`, upstream on lisännyt uuden Cursor-sidonnaisen termin tai työkalun. Lisää sille muunnos tiedostoon `scripts/sync.mjs` (`EDITS` tai `GLOBAL_REWRITES`).
4. Aja `node scripts/verify.mjs` (CI:ssä `node scripts/verify.mjs --ci`). Se tarkistaa oikealla Copilot CLI:llä, että plugin, kaikki sen taidot, agentit ja apuskriptit toimivat.
5. Tarkista diff ja commitoi.

`node scripts/sync.mjs --check` epäonnistuu, jos `pstack/` ei vastaa generaattorin tulosta. Komennon voi ajaa CI:ssä.

## Muutosten tekeminen

Muokkaa lähteitä äläkä generoitua kansiota:

- Copilot CLI -käännökset, paikallisen Windows-ajon ohjeet ja `.NET + Vue 3 + SQL Server + Azure DevOps` -muokkaukset: `EDITS`, `GLOBAL_REWRITES`, `OVERLAYS` ja `EXCLUDE` tiedostossa `scripts/sync.mjs`.
- Windows-yhteensopivat Node/cmd-apuskriptit: `copilot/scripts/`.

Aja sen jälkeen `node scripts/sync.mjs` ja `node scripts/verify.mjs`, ja commitoi lähteet ja `pstack/` samassa commitissa.

[Azure Pipelines -putki](azure-pipelines.yml) tarkistaa generoidun pluginin, ajaa swarm-taidon Git-komennon kahdelle kirjoittavalle agentille ja testaa työpuiden siivousluokituksen Windowsissa. Testit käyttävät väliaikaisia repoja eivätkä tarvitse Copilot-tunnuksia. Ota putki käyttöön Azure DevOpsissa YAML-tiedostosta ja liitä se tarvittaessa päähaaran PR-käytäntöön (*Build validation*).

## Lisenssi

pstack on MIT-lisensoitu, tekijä Lauren Tan. Katso [`pstack/LICENSE`](pstack/LICENSE).
