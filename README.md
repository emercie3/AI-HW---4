# Homework 4 — Content Studio

CLI připraví ze zadaného tématu článek a po ručním schválení jej uloží na disk. LangGraph.js umožňuje zapsat návrat k autorovi jako hranu grafu, uložit mezivýsledky a pokračovat po schválení z jiného procesu.

## Spuštění ve Windows PowerShellu

Použij Node.js 24 LTS s npm. Příkazy spouštěj v kořeni repozitáře, odkud se načítají i prompty.

```powershell
node --version
npm ci
npm run typecheck
npm run build
npm test
Copy-Item .env.example .env
notepad .env
```

Doplň OPENAI_API_KEY a LANGSMITH_API_KEY. Ponech LANGSMITH_TRACING=true a LANGSMITH_PROJECT=content-studio. Pro práci bez trasování nastav LANGSMITH_TRACING=false. OpenAI účtuje model i hledání. Obsah včetně tématu dostává OpenAI a při trasování také LangSmith. Do zadání nevkládej tajné údaje. Klíče patří jen do ignorovaného .env. Testy používají lokální náhrady obou služeb.

```powershell
npm run studio -- run --topic "Jak vzniká polární záře" --audience "středoškoláci" --words 900
$run = Read-Host "Vlož vypsané runId"
npm run studio -- inspect --run-id $run
```

Výchozí jazyk je čeština, změnit jej můžeš pomocí --language. Rozsah je 100 až 2000 slov. Ve stavu PAUSED přečti finalMarkdown, factCheckReport a seoMetadata. Otevři odkazy a ověř tvrzení. Vyber jediný příkaz. Po restartu PowerShellu zadej znovu proměnnou $run.

```powershell
npm run studio -- resume --run-id $run --approve
# nebo
npm run studio -- resume --run-id $run --reject
```

Schválení vytvoří output/&lt;runId&gt;/post.md, seo.json a run.json. Zamítnutí uloží REJECTED bez exportu. Dokončený běh nelze znovu schválit.

## Tok dat

```mermaid
flowchart TD
 START --> researcher
 researcher -->|alespoň dva zdroje| outliner --> writer --> fact_checker
 researcher -->|málo zdrojů| N[NEEDS_REVIEW]
 fact_checker -->|PASS| editor
 fact_checker -->|REVISION_REQUIRED a zbývá pokus| writer
 fact_checker -->|vyčerpáno| N
 editor -->|včetně nové kontroly tvrzení| final_validator
 final_validator -->|oprava| writer
 final_validator -->|vyčerpáno| N
 final_validator -->|PASS| seo
 seo -->|nepodložená metadata| N
 seo --> ready --> approval_gate
 approval_gate -->|interrupt a approve| artifact_writer --> E[END]
 approval_gate -->|reject| E
 N --> E
```

| Role | Poskytovatel a výchozí model | Vstup | Výstup |
|---|---|---|---|
| Researcher | OpenAI gpt-5-mini + web_search | zadání | zdroje a poznámky |
| Outliner | OpenAI gpt-5-mini | zadání, zdroje | sekce a tvrzení |
| Writer | OpenAI gpt-5-mini | osnova, zdroje, minulá verze a připomínky | odstavce po sekcích |
| Fact-checker | OpenAI gpt-5-mini | text a poznámky nebo článek a SEO | posudky nebo verdikt SEO |
| Editor | OpenAI gpt-5-mini | návrh, jazyk, publikum a délka | upravené sekce |
| SEO | OpenAI gpt-5-mini | ověřený text | titulek, popis, klíčová slova, tagy a slug |

Model lze změnit přes OPENAI_MODEL. Musí podporovat Responses, web_search a strukturované výstupy. Soubor src/client.ts načítá pokyny z prompts/ a používá responses.create pro hledání a responses.parse s formátem Zod pro ostatní úlohy.

### Jak číst kód

1. V src/state.ts najdeš vstup a schémata Source, OutlineSection, ClaimReview, FactCheckReport a SeoMetadata. Zod ověří hodnoty při běhu a z.infer odvodí typy pro překladač. Stav ukládá pole reviews z obálky FactCheckReport.
2. V src/graph.ts uzly vracejí jen změněná pole. Nová hodnota pole nahradí předchozí. Writer ponechá osnovu a zdroje, přečte připomínky, přepíše návrh a vyčistí starý posudek i editaci. Verze 1 má nula revizí. Po dvou opravách další neúspěch končí NEEDS_REVIEW. Důvod ukazuje reviewNotes.
3. Researcher čte URL a tituly výhradně z url_citation. K anotaci přiřadí poznámku na témže řádku, datum může chybět. Vydavatele zastupuje doména. Dvě domény samy o sobě nezaručují nezávislost. Model porovnává tvrzení s poznámkami z vyhledávání, úplné stránky znovu nestahuje.
4. V src/checks.ts musí mít každý odstavec s tvrzením přesnou shodu s posudkem a podporu pro uvedené značky. Po editorovi se význam posuzuje znovu. Deterministický final_validator kontroluje posudky, ID, pořadí nadpisů a toleranci délky ±25 %. Sources se sestaví pouze z použitých zdrojů. SEO projde kontrolou formátu a dalším posouzením významu.
5. V src/storage.ts SQLiteSaver rozšiřuje MemorySaver o trvalý zápis celého obsahu a čekajících změn po put a putWrites. Při konstrukci načte obě části z .studio/&lt;runId&gt;/state.sqlite. Každý běh má vlastní databázi a thread_id rovný runId. Vestavěné node:sqlite nevyžaduje kompilaci nativního doplňku ve Windows. Zachovej verzi Node a lockfile, formát závisí na interním uspořádání saveru. Používej jen vlastní lokální databáze a jeden proces zápisu na běh.
6. V src/cli.ts spouští resume příkaz Command se schválením nebo zamítnutím. Při selhání API či schématu vrátí CLI nenulový kód a inspect ukáže FAILED a obecnou chybu bez obsahu odpovědi. Ověř klíče, model a připojení a spusť nový běh.

## Skutečná ukázka a trasování

[Skutečný trace v LangSmith](https://eu.smith.langchain.com/o/347458ad-1795-4152-9589-979be0031702/projects/p/b22989ec-6b17-45de-8705-66e1527bd7dd/r/01a29a24-71de-7000-8000-02bf614b4509?poll=true) vyžaduje přístup k projektu. Ukázka v examples/ používá gpt-5.4-mini, 240 cílových slov a nula revizí. V evropském regionu nastav LANGSMITH_ENDPOINT=https://eu.api.smith.langchain.com. Další ukázku vytvoříš v PowerShellu.

```powershell
New-Item -ItemType Directory -Force examples,docs
Copy-Item "output/$run/post.md" examples/example-post.md
Copy-Item "output/$run/seo.json" examples/example-seo.json
Copy-Item "output/$run/run.json" examples/example-run.json
```

V LangSmith otevři projekt content-studio a filtruj metadata runId podle $run. Rozbal Content Studio, LangGraph a jednotlivá volání OpenAI. Resume obnovuje rodiče přes uložené hlavičky trace. Zkontroluj rozhodnutí, approval_gate i artifact_writer. Ulož snímek bez citlivých údajů do docs/trace.png. Počet oprav přečti z revisionCount. Nula je platný výsledek.

## Retrospektiva

V offline testu se podařilo prokázat skutečnou hranu writer → fact_checker → writer → fact_checker, přerušení i schválení v novém procesu. Test kontroluje shodné trace_id na hranici klienta LangSmith. V evropském LangSmith jsme ověřili společný trace včetně obnovení a exportu. Windows zbývá ověřit. Přesná shoda textu odhalí vynechaný posudek, ale může odmítnout i změnu interpunkce. Dalším zlepšením by byly archivované úryvky originálů a ukládání pouze změněných záznamů do SQLite.

## Dokumentace

[Responses a web search](https://developers.openai.com/api/docs/guides/tools-web-search) · [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) · [Graph API](https://docs.langchain.com/oss/javascript/langgraph/graph-api) · [Přerušení](https://docs.langchain.com/oss/javascript/langgraph/interrupts) · [Perzistence](https://docs.langchain.com/oss/javascript/langgraph/persistence) · [LangSmith](https://docs.langchain.com/langsmith/distributed-tracing) · [SQLite](https://nodejs.org/api/sqlite.html)
