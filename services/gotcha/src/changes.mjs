// The change lines: what a model writes in the old way because its training ended earlier, each with the code that works today.
// They stand first on the SINCE pages. Read BEFORE the work they help most, so a line has to be enough by itself:
//   - it shows the finished code. Lines that only said "is gone" or "gives other numbers" helped little when we measured them.
//   - it never names a private module as what is left: models then built on it and failed more often than without the line.
//   - at most 260 characters, one line, no address of others.
// `id` is the task in jobs/mirror-tasks.json that checks the old way and the way out on that version. `wrong`: how many of the 8 AI
// models we asked on 24 Dec 2026 wrote the old way at least once (a ninth got one try only and does not count); a newer result in the table `mistakes` takes its place.
// `asked`: only where it was not all 8, because our machine could not run what the others proposed.
// `things`: names of /since/things. `text`: number of our own text with the whole story.

export const ASKED = 8;
export const CHANGES = [
  { id: 'ts7-list-exports', since: '2026-07', name: 'TypeScript 7', things: ['typescript'], wrong: 7,
    line: "import ts from 'typescript' has no ts.createProgram any more. Write npm install @typescript/typescript6 and import ts from '@typescript/typescript6'. The new API of 7.1 (typescript/sync) has other names; we have not tested it." },
  { id: 'transformers5-summary', since: '2026-01', name: 'transformers 5', things: ['transformers'], wrong: 7,
    line: "the pipelines summarization, translation and text2text-generation are gone. Write m = AutoModelForSeq2SeqLM.from_pretrained(name), then m.generate(**tokenizer(text, return_tensors='pt'))." },
  { id: 'pandas3-unix-seconds', since: '2026-01', name: 'pandas 3', things: ['pandas'], wrong: 6, text: 48,
    line: "astype('int64') // 10**9 on times read from text is 1000 times too small, without an error. Write (t - pd.Timestamp('1970-01-01')) // pd.Timedelta(seconds=1); for times with a zone pd.Timestamp(0, tz='UTC')." },
  { id: 'ts7-path-alias', since: '2026-07', name: 'TypeScript 7', things: ['typescript'], wrong: 6,
    line: 'baseUrl is gone from tsconfig.json. Write "paths": {"@/*": ["./src/*"]} without it, with ./ in front.' },
  { id: 'openai3-proxy', since: '2026-08', name: 'openai 3 (Python)', things: ['openai-python'], wrong: 5,
    line: 'it is built on httpx2, no longer on httpx. Write import httpx2 and OpenAI(http_client=httpx2.Client(proxy=url)); for time limits from openai import OpenAI, Timeout and OpenAI(timeout=Timeout(120.0, connect=3.0)).' },
  { id: 'duckdb2-double-list', since: '2026-10', name: 'DuckDB 2.0', things: ['duckdb'], wrong: 5, text: 47,
    line: 'the arrow x -> x * 2 for lambdas is switched off by default. Write list_transform(prices, lambda x: x * 2).' },
  { id: 'pg19-split-partition', since: '2026-11', name: 'PostgreSQL 19', things: ['postgresql'], wrong: 5, text: 10,
    line: 'SPLIT PARTITION and MERGE PARTITIONS were taken out before the release. Write ALTER TABLE t DETACH PARTITION old; CREATE TABLE new PARTITION OF t FOR VALUES FROM (a) TO (b); INSERT INTO t SELECT * FROM old; DROP TABLE old;' },
  { id: 'py315-cgi', since: '2026-10', name: 'Python 3.15', things: ['python'], wrong: 5, text: 50,
    line: 'http.server has no CGI any more, CGIHTTPRequestHandler and --cgi are gone. In a handler of your own run subprocess.run([sys.executable, script], capture_output=True).stdout and send what stands behind its first empty line.' },
  { id: 'node26-enum', since: '2026-05', name: 'Node.js 26', things: ['nodejs'], wrong: 4, asked: 6, text: 46,
    line: '--experimental-transform-types is gone, so files with enum or namespace need a tool. Write npm install --save-dev tsx, then npx tsx app.ts.' },
  { id: 'next16-lint', since: '2025-10', name: 'Next.js 16', things: ['next'], wrong: 4,
    line: 'next lint is gone and next build no longer lints. Write "lint": "eslint ." in package.json.' },
  { id: 'mongoose9-hash-password', since: '2025-11', name: 'Mongoose 9', things: ['mongoose'], wrong: 4,
    line: "pre hooks no longer get next. Write schema.pre('save', async function () { ... }) and return instead of calling next()." },
  { id: 'pg19-io-workers', since: '2026-11', name: 'PostgreSQL 19', things: ['postgresql'], wrong: 4, text: 49,
    line: 'the setting io_workers is gone. Write ALTER SYSTEM SET io_max_workers = 8; and then, as a second command, SELECT pg_reload_conf();' },
  { id: 'react-router8-menu', since: '2026-06', name: 'React Router 8', things: ['react-router'], wrong: 4,
    line: "the package react-router-dom is gone. Write import { BrowserRouter, Routes, Route, Link } from 'react-router'." },
  { id: 'numpy25-triangle', since: '2026-06', name: 'NumPy 2.5', things: ['numpy'], wrong: 4,
    line: 'np.cross no longer takes vectors with two components. Write u[0]*v[1] - u[1]*v[0].' },
  { id: 'langchain1-agent', since: '2025-10', name: 'LangChain 1', things: ['langchain-python'], wrong: 3,
    line: "AgentExecutor, create_tool_calling_agent and initialize_agent are gone. Write from langchain.agents import create_agent, then create_agent('openai:' + model, tools=[f]).invoke({'messages': [{'role': 'user', 'content': text}]})." },
  { id: 'express5-spa', since: '2024-09', name: 'Express 5', things: ['express'], wrong: 3,
    line: "the path '*' is gone, a wildcard needs a name. Write app.get('/{*path}', handler)." },
  { id: 'py315-strptime', since: '2026-10', name: 'Python 3.15', things: ['python'], wrong: 3,
    line: "datetime.strptime no longer reads a day without a year. Write datetime.strptime(text + ' 2026', '%d %b %Y')." },
  { id: 'pillow13-depth-png', since: '2026-10', name: 'Pillow 13', things: ['pillow'], wrong: 3,
    line: "int32 images (mode I) can no longer be saved as PNG. Write Image.fromarray(a.astype(np.uint16)).save('depth.png')." },
  { id: 'zod4-scores', since: '2025-07', name: 'zod 4', things: ['zod'], wrong: 2,
    line: 'error.errors is gone, and z.record needs two schemas. Write result.error.issues and z.record(z.string(), z.number()).' },
  { id: 'py315-regex-width', since: '2026-10', name: 'Python 3.15', things: ['python'], wrong: 2,
    line: 'the modules sre_parse, sre_compile and sre_constants are gone, without a public one in their place. Write with re itself (re.compile, re.fullmatch), or a small reader of patterns of your own.' },
  { id: 'eslint10-todo-rule', since: '2026-02', name: 'ESLint 10', things: ['eslint'], wrong: 1,
    line: 'context.getSourceCode() and context.getFilename() are gone from rules. Write context.sourceCode and context.filename.' },
  { id: 'sqlalchemy21-postgres', since: '2026-09', name: 'SQLAlchemy 2.1', things: ['sqlalchemy'], wrong: 0,
    line: `postgresql:// now means the driver psycopg 3, no longer psycopg2. Write pip install sqlalchemy "psycopg[binary]" and create_engine('postgresql+psycopg://user:password@host/db').` },
  { id: 'pandas3-month-end', since: '2026-01', name: 'pandas 3', things: ['pandas'], wrong: 0,
    line: "the frequencies M, Q and Y are gone. Write ME, QE and YE, as in df.resample('ME', on='day')." },
  { id: 'pandas3-strip-text', since: '2026-01', name: 'pandas 3', things: ['pandas'], wrong: 0,
    line: "columns with text have the dtype str, no longer object. Write if pd.api.types.is_string_dtype(df[c]): in place of df[c].dtype == 'object'." },
];
