/**
 * Small syntax highlighter for the code views (repo files, PR diffs and
 * fenced code in Markdown). No dependencies, no network.
 *
 * It works line by line, so numbered lines and diffs keep their structure;
 * multi-line comments and strings carry over to the next line. Every piece
 * of source text is HTML-escaped before it's wrapped in a <span>.
 *
 *   const hl = createHighlighter("ts");
 *   hl.line("const a = 1;")  →  '<span class="hl-keyword">const</span> a …'
 */

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s) => s.replace(/[&<>"']/g, (c) => ESC[c]);
const wrap = (cls, text) => (cls ? `<span class="hl-${cls}">${esc(text)}</span>` : esc(text));
const words = (s) => new Set(s.split(/\s+/).filter(Boolean));

/* ---------- Shared rules ---------- */

const WS = [/\s+/y, null];
const NUMBER = [/(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)[a-zA-Z]*/y, "number"];
const DQ = [/"(?:[^"\\]|\\.)*"?/y, "string"];
const SQ = [/'(?:[^'\\]|\\.)*'?/y, "string"];
const PUNCT = [/[{}()[\];,.]/y, "punct"];
const OPERATOR = [/[+\-*/%=<>!&|^~?:]+/y, "operator"];

/**
 * Word rule: keywords, literals, built-in types, types (Capitalised in
 * C-like languages) and function calls (word followed by "(").
 */
function wordRule(re, { keywords, literals = words("true false null"), types = new Set(), builtins = new Set(), capitalTypes = true, ignoreCase = false }) {
    const norm = ignoreCase ? (w) => w.toLowerCase() : (w) => w;
    return [
        re,
        (word, line, end) => {
            const w = norm(word);
            if (keywords.has(w)) return "keyword";
            if (literals.has(w)) return "literal";
            if (types.has(w)) return "type";
            if (builtins.has(w)) return "builtin";
            if (/^\s*\(/.test(line.slice(end))) return "function";
            if (capitalTypes && /^[A-Z][A-Za-z0-9_]*[a-z][A-Za-z0-9_]*$/.test(word)) return "type";
            if (/^[A-Z][A-Z0-9_]+$/.test(word) && word.length > 1) return "constant";
            return null;
        },
    ];
}

const C_BLOCK = { start: "/*", end: "*/", cls: "comment" };
const LINE_COMMENT = (marker) => [new RegExp(`${marker.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}.*`, "y"), "comment"];

/** C-family template: // and /* comments, strings, numbers, words. */
function cLike({ keywords, types, builtins, literals, extraRules = [], blocks = [], strings = [DQ, SQ] }) {
    return {
        blocks: [C_BLOCK, ...blocks],
        rules: [WS, LINE_COMMENT("//"), ...extraRules, ...strings, NUMBER, wordRule(/[A-Za-z_$][\w$]*/y, { keywords: words(keywords), types: words(types || ""), builtins: words(builtins || ""), literals: literals && words(literals) }), PUNCT, OPERATOR],
    };
}

/* ---------- Languages ---------- */

const JS_KEYWORDS = `break case catch class const continue debugger default delete do else export extends finally for from function
    if import in instanceof let new of return static super switch this throw try typeof var void while with yield async await get set as`;
const TS_EXTRA = `type interface enum implements namespace declare abstract private protected public readonly keyof infer is satisfies module`;

const DEFS = {};

DEFS.js = cLike({
    keywords: JS_KEYWORDS,
    literals: "true false null undefined NaN Infinity",
    builtins: "console window document Math JSON Object Array String Number Promise Map Set Date Error RegExp Symbol require module exports process",
    blocks: [{ start: "`", end: "`", cls: "string", escape: true }],
    extraRules: [[/\/(?![*/\s])(?:[^/\\\n[]|\\.|\[(?:[^\]\\]|\\.)*\])+\/[dgimsuyv]*(?=\s*[.,;)\]}]|\s*$)/y, "regex"], [/@[\w.]+/y, "meta"]],
});
DEFS.ts = cLike({
    keywords: `${JS_KEYWORDS} ${TS_EXTRA}`,
    literals: "true false null undefined NaN Infinity",
    types: "string number boolean any unknown never void object bigint symbol",
    builtins: "console window document Math JSON Object Array String Number Promise Map Set Date Error RegExp Symbol Record Partial Pick Omit Readonly",
    blocks: [{ start: "`", end: "`", cls: "string", escape: true }],
    extraRules: [[/@[\w.]+/y, "meta"]],
});
DEFS.java = cLike({
    keywords: `abstract assert break case catch class continue default do else enum extends final finally for if implements import
        instanceof interface native new package private protected public return static strictfp super switch synchronized this throw throws
        transient try volatile while var record sealed permits yield`,
    types: "boolean byte char double float int long short void String Integer Long Double Boolean Object List Map Set",
    extraRules: [[/@\w+/y, "meta"]],
    blocks: [{ start: '"""', end: '"""', cls: "string" }],
});
DEFS.kotlin = cLike({
    keywords: `as break class continue do else for fun if in interface is null object package return super this throw try typealias
        val var when while by catch constructor finally get import init set where abstract data enum open override private
        protected public sealed suspend companion inline lateinit internal`,
    types: "Int Long Double Float Boolean String Char Unit Any Nothing List Map Set",
    extraRules: [[/@\w+/y, "meta"]],
    blocks: [{ start: '"""', end: '"""', cls: "string" }],
});
DEFS.c = cLike({
    keywords: `auto break case const continue default do else enum extern for goto if inline register restrict return sizeof static struct
        switch typedef union volatile while`,
    types: "char double float int long short signed unsigned void bool size_t uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t FILE",
    literals: "true false NULL",
    extraRules: [[/#\s*\w+/y, "meta"]],
});
DEFS.cpp = cLike({
    keywords: `alignas alignof auto break case catch class const constexpr const_cast continue decltype default delete do dynamic_cast else enum
        explicit export extern for friend goto if inline mutable namespace new noexcept operator private protected public register
        reinterpret_cast return sizeof static static_assert static_cast struct switch template this throw try typedef typeid typename
        union using virtual volatile while override final co_await co_return co_yield concept requires`,
    types: "bool char double float int long short signed unsigned void wchar_t size_t string vector map set auto std",
    literals: "true false nullptr NULL",
    extraRules: [[/#\s*\w+/y, "meta"]],
});
DEFS.cs = cLike({
    keywords: `abstract as base break case catch checked class const continue default delegate do else enum event explicit extern finally
        fixed for foreach goto if implicit in interface internal is lock namespace new operator out override params private protected
        public readonly ref return sealed sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using virtual
        volatile while var async await get set init record yield when where`,
    types: "bool byte char decimal double float int long object sbyte short string uint ulong ushort void dynamic",
    extraRules: [[/\[[A-Z]\w*(?:\(.*?\))?\]/y, "meta"], [/#\w+/y, "meta"], [/@"(?:[^"]|"")*"?/y, "string"], [/\$"(?:[^"\\]|\\.)*"?/y, "string"]],
});
DEFS.go = cLike({
    keywords: `break case chan const continue default defer else fallthrough for func go goto if import interface map package range return
        select struct switch type var`,
    types: "bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr any",
    literals: "true false nil iota",
    builtins: "append cap close copy delete len make new panic print println recover",
    blocks: [{ start: "`", end: "`", cls: "string" }],
});
DEFS.rust = cLike({
    keywords: `as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return
        self Self static struct super trait type unsafe use where while`,
    types: "bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize String Vec Option Result Box",
    literals: "true false None Some Ok Err",
    extraRules: [[/#!?\[.*?\]/y, "meta"], [/'[a-z_]\w*(?!')/y, "meta"], [/\w+!/y, "builtin"]],
});
DEFS.swift = cLike({
    keywords: `associatedtype class deinit enum extension fileprivate func import init inout internal let open operator private protocol
        public rethrows static struct subscript typealias var break case continue default defer do else fallthrough for guard if in
        repeat return switch where while as catch is super self Self throw throws try async await some any`,
    types: "Int Double Float Bool String Character Array Dictionary Set Void Optional",
    literals: "true false nil",
    extraRules: [[/@\w+/y, "meta"]],
    blocks: [{ start: '"""', end: '"""', cls: "string" }],
});
DEFS.dart = cLike({
    keywords: `abstract as assert async await break case catch class const continue covariant default deferred do dynamic else enum export
        extends extension external factory final finally for get if implements import in interface is late library mixin new on
        operator part required rethrow return set show static super switch sync this throw try typedef var void while with yield`,
    types: "int double num bool String List Map Set Future Stream Object dynamic void Widget",
    extraRules: [[/@\w+/y, "meta"]],
    blocks: [{ start: "'''", end: "'''", cls: "string" }, { start: '"""', end: '"""', cls: "string" }],
});
DEFS.scala = cLike({
    keywords: `abstract case catch class def do else extends final finally for forSome if implicit import lazy match new object override
        package private protected return sealed super this throw trait try type val var while with yield given using enum then`,
    types: "Int Long Double Float Boolean String Char Unit Any Nothing List Map Set Option",
    literals: "true false null None Some",
    blocks: [{ start: '"""', end: '"""', cls: "string" }],
});
DEFS.php = cLike({
    keywords: `abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty
        enddeclare endfor endforeach endif endswitch endwhile extends final finally fn for foreach function global goto if implements
        include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly
        require require_once return static switch throw trait try unset use var while yield`,
    literals: "true false null TRUE FALSE NULL",
    extraRules: [[/\$\w+/y, "variable"], LINE_COMMENT("#"), [/<\?php|\?>/y, "meta"]],
});

const PY_KEYWORDS = words(`and as assert async await break class continue def del elif else except finally for from global if import in is
    lambda nonlocal not or pass raise return try while with yield match case self cls`);
DEFS.python = {
    blocks: [
        { start: '"""', end: '"""', cls: "string" },
        { start: "'''", end: "'''", cls: "string" },
    ],
    rules: [
        WS,
        LINE_COMMENT("#"),
        [/@[\w.]+/y, "meta"],
        [/[rbfuRBFU]{1,2}(?="|')/y, "string"],
        DQ,
        SQ,
        NUMBER,
        wordRule(/[A-Za-z_]\w*/y, {
            keywords: PY_KEYWORDS,
            literals: words("True False None"),
            builtins: words("print len range enumerate zip map filter list dict set tuple str int float bool type isinstance open super sorted sum min max any all abs input"),
        }),
        PUNCT,
        OPERATOR,
    ],
};

DEFS.ruby = {
    blocks: [{ start: "=begin", end: "=end", cls: "comment" }],
    rules: [
        WS,
        LINE_COMMENT("#"),
        [/:[A-Za-z_]\w*[?!]?/y, "literal"],
        [/@{1,2}\w+|\$\w+/y, "variable"],
        DQ,
        SQ,
        NUMBER,
        wordRule(/[A-Za-z_]\w*[?!]?/y, {
            keywords: words(`alias and begin break case class def defined? do else elsif end ensure for if in module next not or redo rescue
                retry return self super then undef unless until when while yield require require_relative attr_accessor attr_reader private protected public`),
            literals: words("true false nil"),
        }),
        PUNCT,
        OPERATOR,
    ],
};

DEFS.lua = {
    blocks: [{ start: "--[[", end: "]]", cls: "comment" }, { start: "[[", end: "]]", cls: "string" }],
    rules: [
        WS,
        LINE_COMMENT("--"),
        DQ,
        SQ,
        NUMBER,
        wordRule(/[A-Za-z_]\w*/y, {
            keywords: words("and break do else elseif end for function goto if in local not or repeat return then until while"),
            literals: words("true false nil"),
            builtins: words("print pairs ipairs require table string math type tostring tonumber"),
        }),
        PUNCT,
        OPERATOR,
    ],
};

DEFS.shell = {
    blocks: [],
    rules: [
        WS,
        [/#!.*/y, "meta"],
        [/#.*/y, "comment"],
        [/\$\{[^}]*\}|\$\(|\$[\w@#?$!*-]/y, "variable"],
        DQ,
        [/'[^']*'?/y, "string"],
        [/(?<![\w-])-{1,2}[\w-]+/y, "attr"],
        NUMBER,
        wordRule(/[A-Za-z_][\w-]*/y, {
            keywords: words("if then else elif fi case esac for while until do done in function return select local export readonly declare set unset shift exit"),
            builtins: words("echo cd ls cat grep sed awk mkdir rm cp mv chmod chown sudo npm npx node git docker curl wget pip python source test printf read"),
            literals: words("true false"),
            capitalTypes: false,
        }),
        [/[{}()[\];|&<>=]+/y, "operator"],
    ],
};

DEFS.sql = {
    blocks: [C_BLOCK],
    rules: [
        WS,
        LINE_COMMENT("--"),
        SQ,
        [/"(?:[^"]|"")*"?/y, "variable"],
        [/\$\d+|:\w+|@\w+/y, "variable"],
        NUMBER,
        wordRule(/[A-Za-z_]\w*/y, {
            ignoreCase: true,
            capitalTypes: false,
            keywords: words(`select from where and or not insert into values update set delete create table alter drop index view join left right
                inner outer full cross on as group by order having limit offset union all distinct case when then else end is null in exists
                between like ilike primary key foreign references default unique check constraint returning with recursive begin commit
                rollback transaction if cascade asc desc using grant revoke trigger function returns language replace do generated always identity`),
            types: words("int integer bigint smallint serial bigserial varchar char text boolean bool date time timestamp timestamptz numeric decimal real float double jsonb json uuid bytea"),
            literals: words("true false null"),
            builtins: words("count sum avg min max now coalesce lower upper length cast exists array_agg jsonb_agg row_number"),
        }),
        PUNCT,
        OPERATOR,
    ],
};

DEFS.css = {
    blocks: [C_BLOCK],
    rules: [
        WS,
        LINE_COMMENT("//"), // SCSS / Less
        DQ,
        SQ,
        [/@[\w-]+/y, "keyword"],
        [/#[\da-fA-F]{3,8}\b/y, "number"],
        [/--[\w-]+/y, "variable"],
        [/\$[\w-]+/y, "variable"],
        [/[\w-]+(?=\s*:(?!:)[^{;]*(?:;|$))/y, "property"],
        [/-?\d*\.?\d+(?:px|em|rem|%|vh|vw|s|ms|deg|fr|ch|ex|pt)?/y, "number"],
        [/[.#][\w-]+/y, "type"],
        [/::?[\w-]+/y, "meta"],
        [/!important/y, "keyword"],
        [/[\w-]+(?=\()/y, "function"],
        [/[a-z][\w-]*/y, (w, line) => (/\{\s*$/.test(line) || !line.includes(":") ? "tag" : null)],
        [/[{}()[\];,:>+~*=]/y, "punct"],
    ],
};

DEFS.html = {
    blocks: [{ start: "<!--", end: "-->", cls: "comment" }],
    rules: [
        WS,
        [/<\/?[A-Za-z][\w:.-]*/y, "tag"],
        [/\/?>/y, "tag"],
        [/[A-Za-z_:@#][\w:.@-]*(?==)/y, "attr"],
        DQ,
        SQ,
        [/&[#\w]+;/y, "literal"],
        [/\{\{|\}\}/y, "meta"],
        [/[^<&{\s="']+/y, null],
    ],
};

DEFS.json = {
    blocks: [],
    rules: [
        WS,
        LINE_COMMENT("//"),
        [/"(?:[^"\\]|\\.)*"(?=\s*:)/y, "property"],
        DQ,
        NUMBER,
        [/true|false|null/y, "literal"],
        PUNCT,
        [/:/y, "punct"],
    ],
};

DEFS.yaml = {
    blocks: [],
    rules: [
        WS,
        [/#.*/y, "comment"],
        [/^---$|^\.\.\.$/y, "meta"],
        [/(?:- )?[\w.\-/"' ]+?(?=:(?:\s|$))/y, "property"],
        [/[&*][\w-]+/y, "variable"],
        [/!!?\w+/y, "meta"],
        DQ,
        SQ,
        [/(?:true|false|yes|no|null|on|off|~)(?=\s*(?:#|$))/y, "literal"],
        [/-?\d[\d_.]*(?=\s*(?:#|$))/y, "number"],
        [/[[\]{},:|>-]/y, "punct"],
        [/[^\s#]+/y, null],
    ],
};

DEFS.toml = {
    blocks: [{ start: '"""', end: '"""', cls: "string" }],
    rules: [
        WS,
        [/[#;].*/y, "comment"],
        [/^\s*\[\[?[^\]]*\]\]?/y, "tag"],
        [/[\w.-]+(?=\s*=)/y, "property"],
        DQ,
        SQ,
        [/true|false/y, "literal"],
        NUMBER,
        [/[=[\]{},]/y, "punct"],
    ],
};

DEFS.markdown = {
    blocks: [],
    rules: [
        [/^#{1,6} .*/y, "keyword"],
        [/^\s*(?:[-*+]|\d+\.)(?= )/y, "punct"],
        [/^>.*/y, "comment"],
        [/`[^`]*`?/y, "string"],
        [/\*\*[^*]+\*\*|__[^_]+__/y, "type"],
        [/\[[^\]]*\]\([^)]*\)/y, "attr"],
        [/[^`*_[#>\s]+|\s+/y, null],
    ],
};

DEFS.dockerfile = {
    blocks: [],
    rules: [
        WS,
        [/#.*/y, "comment"],
        [/^\s*(?:FROM|RUN|CMD|LABEL|EXPOSE|ENV|ADD|COPY|ENTRYPOINT|VOLUME|USER|WORKDIR|ARG|ONBUILD|STOPSIGNAL|HEALTHCHECK|SHELL|AS)\b/iy, "keyword"],
        [/\bAS\b/y, "keyword"],
        [/\$\{?\w+\}?/y, "variable"],
        DQ,
        SQ,
        [/--[\w-]+/y, "attr"],
        [/[^\s"'$#]+/y, null],
    ],
};

DEFS.diff = {
    blocks: [],
    rules: [[/^@@.*/y, "meta"], [/^\+.*/y, "inserted"], [/^-.*/y, "deleted"], [/.+/y, null]],
};

/* ---------- Language detection ---------- */

const ALIASES = {
    js: "js", mjs: "js", cjs: "js", jsx: "js", javascript: "js", node: "js",
    ts: "ts", tsx: "ts", mts: "ts", cts: "ts", typescript: "ts",
    java: "java", kt: "kotlin", kts: "kotlin", kotlin: "kotlin", groovy: "java", gradle: "java",
    c: "c", h: "c", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp", "c++": "cpp", ino: "cpp",
    cs: "cs", csharp: "cs", go: "go", golang: "go", rs: "rust", rust: "rust", swift: "swift", dart: "dart",
    scala: "scala", sc: "scala", php: "php",
    py: "python", pyw: "python", pyi: "python", python: "python", py3: "python", gd: "python",
    rb: "ruby", ruby: "ruby", rake: "ruby", gemspec: "ruby", lua: "lua",
    sh: "shell", bash: "shell", zsh: "shell", fish: "shell", shell: "shell", console: "shell", ps1: "shell", bat: "shell", cmd: "shell",
    sql: "sql", psql: "sql", mysql: "sql", pgsql: "sql",
    css: "css", scss: "css", sass: "css", less: "css", styl: "css",
    html: "html", htm: "html", xml: "html", svg: "html", vue: "html", svelte: "html", astro: "html", xhtml: "html", plist: "html", csproj: "html", xaml: "html",
    json: "json", jsonc: "json", json5: "json", webmanifest: "json", ipynb: "json",
    yml: "yaml", yaml: "yaml", toml: "toml", ini: "toml", cfg: "toml", conf: "toml", properties: "toml", env: "toml", editorconfig: "toml",
    md: "markdown", markdown: "markdown", mdx: "markdown",
    dockerfile: "dockerfile", docker: "dockerfile", diff: "diff", patch: "diff",
};

const FILE_NAMES = {
    dockerfile: "dockerfile", makefile: "shell", gemfile: "ruby", rakefile: "ruby", podfile: "ruby", vagrantfile: "ruby",
    ".bashrc": "shell", ".zshrc": "shell", ".profile": "shell", ".gitignore": "shell", ".dockerignore": "shell",
    ".env": "toml", ".npmrc": "toml", ".editorconfig": "toml", "package.json": "json", "tsconfig.json": "json",
};

/** Language id for a file path or a Markdown fence info string ("ts", "python"…); null when unknown. */
export function languageOf(pathOrLang) {
    if (!pathOrLang) return null;
    const name = String(pathOrLang).split("/").pop().toLowerCase();
    if (FILE_NAMES[name]) return FILE_NAMES[name];
    if (name.startsWith("dockerfile")) return "dockerfile";
    if (name.startsWith(".env")) return "toml";
    if (ALIASES[name]) return ALIASES[name];
    const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
    return ALIASES[ext] || null;
}

/* ---------- Tokenizer ---------- */

/** Index just past `end` in `line`, searching from `from`; -1 if it isn't on this line. */
function findEnd(line, from, end, escape) {
    for (let i = from; i < line.length; i++) {
        if (escape && line[i] === "\\") {
            i++;
            continue;
        }
        if (line.startsWith(end, i)) return i + end.length;
    }
    return -1;
}

/** Lines longer than this are shown plain: minified files would be slow and unreadable anyway. */
const MAX_LINE = 2000;

/**
 * A stateful highlighter: call line() for each line in order. Unknown
 * languages come back escaped but uncoloured.
 */
export function createHighlighter(lang) {
    const def = DEFS[lang];
    let open = null; // multi-line comment/string still open from earlier lines

    return {
        lang: def ? lang : null,
        reset() {
            open = null;
        },
        line(line) {
            if (!def || line.length > MAX_LINE) return esc(line);
            let out = "";
            let i = 0;

            if (open) {
                const end = findEnd(line, 0, open.end, open.escape);
                if (end < 0) return wrap(open.cls, line);
                out += wrap(open.cls, line.slice(0, end));
                i = end;
                open = null;
            }

            outer: while (i < line.length) {
                for (const block of def.blocks) {
                    if (!line.startsWith(block.start, i)) continue;
                    const end = findEnd(line, i + block.start.length, block.end, block.escape);
                    if (end < 0) {
                        out += wrap(block.cls, line.slice(i));
                        open = block;
                        break outer;
                    }
                    out += wrap(block.cls, line.slice(i, end));
                    i = end;
                    continue outer;
                }
                for (const [re, cls] of def.rules) {
                    re.lastIndex = i;
                    const m = re.exec(line);
                    if (!m || !m[0]) continue;
                    const kind = typeof cls === "function" ? cls(m[0], line, i + m[0].length) : cls;
                    out += wrap(kind, m[0]);
                    i += m[0].length;
                    continue outer;
                }
                out += esc(line[i]);
                i++;
            }
            return out;
        },
    };
}

/** Highlighted HTML, one string per line. */
export function highlightLines(text, lang) {
    const hl = createHighlighter(lang);
    return String(text).split("\n").map((line) => hl.line(line));
}

/** Highlighted HTML of a whole snippet (lines joined with "\n"). */
export function highlightCode(text, lang) {
    return highlightLines(text, lang).join("\n");
}

/** Readable name for a language id, for labels. */
export const LANGUAGE_NAMES = {
    js: "JavaScript", ts: "TypeScript", java: "Java", kotlin: "Kotlin", c: "C", cpp: "C++", cs: "C#", go: "Go", rust: "Rust",
    swift: "Swift", dart: "Dart", scala: "Scala", php: "PHP", python: "Python", ruby: "Ruby", lua: "Lua", shell: "Shell",
    sql: "SQL", css: "CSS", html: "HTML / XML", json: "JSON", yaml: "YAML", toml: "TOML / INI", markdown: "Markdown",
    dockerfile: "Dockerfile", diff: "Diff",
};
