/* =========================================================================
 * tax-tools - test/verify.js
 * =========================================================================
 * publish.js 実行後の生成物（tax-tools/index.html および
 * tax-tools/apps/{slug}/index.html 5件）が「共通契約」どおりに
 * 生成されているかを検証する回帰テスト。
 *
 * 前提: あらかじめ `node publish.js` を実行して生成物を作ってあること。
 *       本スクリプト自身は生成を行わない（検証のみ）。
 *
 * 検証内容:
 *   1. tax-tools/index.html が存在し、5アプリ分のslugすべてへの参照
 *      （iframe src 等）が含まれること
 *   2. index.html に noindex メタタグが含まれること
 *   3. apps/{slug}/index.html が5件すべて存在し、ファイルサイズが
 *      元ファイルと比べて極端に小さくない（コピー漏れ・空ファイル化の検知）こと
 *      ※ publish.js はコメント追加とメタタグ追加のみを行う契約なので、
 *        生成ファイルは常に元ファイル以上のサイズになるはず
 *   4. 各生成ファイルに noindex メタタグが含まれること
 *   5. 各生成ファイルの <script> 部分を抽出し、`node --check` 相当の
 *      構文チェックが通ること（コピー時の文字化け・破損検知）
 *   6. 生成元コメント（自動生成である旨・publish.js による生成である旨）が
 *      各生成ファイルの冒頭に含まれること
 *
 * 実行方法: node test/verify.js  (tax-tools ディレクトリ内、または
 *           プロジェクトルートどこからでも可。パスは __dirname 基準)
 * 終了コード: 全件PASSなら0、1件でもNGがあれば1
 * ========================================================================= */

'use strict';

var fs = require('fs');
var path = require('path');
var os = require('os');
var cp = require('child_process');

// -------------------------------------------------------------------------
// 定数（共通契約に固定されているサイトルート・5アプリ定義）
// -------------------------------------------------------------------------
var SITE_ROOT = path.join(__dirname, '..');
var HOST_HTML_PATH = path.join(SITE_ROOT, 'index.html');

var APPS = [
  {
    slug: 'hojinnari-hikaku',
    title: '法人成り比較',
    icon: '🏢',
    src: 'C:\\Users\\toppi\\Desktop\\会計事務所用(claudcode)\\法人成り、個人事業主+法人、個人事業主　比較\\法人成り比較シミュレーション.html'
  },
  {
    slug: 'yakuin',
    title: '役員報酬・法人税',
    icon: '👔',
    src: 'C:\\Users\\toppi\\Desktop\\会計事務所用(claudcode)\\役員報酬　シミュレーション\\役員報酬シミュレーター.html'
  },
  {
    slug: 'zeikin-shaho',
    title: '個人の税金・社保',
    icon: '💴',
    src: 'C:\\Users\\toppi\\Desktop\\claudecode\\税金社保計算シミュ\\tax-simulator.html'
  },
  {
    slug: 'setsubi',
    title: '設備投資 税制選択',
    icon: '🏭',
    src: 'C:\\Users\\toppi\\Desktop\\会計事務所用(claudcode)\\一括償却と税額控除比較\\設備投資_税制選択シミュレーター.html'
  },
  {
    slug: 'mochikabu',
    title: '持株会社・相続対策',
    icon: '🏛',
    src: 'C:\\Users\\toppi\\Desktop\\会計事務所用(claudcode)\\資産管理法人シミュレーション\\index.html'
  }
];

var pass = 0;
var fail = 0;

// 条件を検証してpass/failを集計・表示
function ok(label, cond, detail) {
  if (cond) {
    pass++;
    console.log('✓ ' + label);
  } else {
    fail++;
    console.log('✗ ' + label + (detail ? ' : ' + detail : ''));
  }
}

function readText(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch (e) {
    return null;
  }
}

function statSizeOf(p) {
  try {
    return fs.statSync(p).size;
  } catch (e) {
    return null;
  }
}

// index.html が slug への参照を含むかどうかを判定する。
// 実装パターンA: <iframe src="apps/{slug}/index.html"> のようにパスがリテラルで書かれている
// 実装パターンB: APPS配列等にslugが文字列として存在し、'apps/' + slug + '/index.html' や
//               `apps/${slug}/index.html` のように実行時にsrcを組み立てるデータ駆動実装
// （データ駆動のタブ実装のほうがむしろ自然なため、両方を許容する）
function hasSlugReference(html, slug) {
  var literalPattern = new RegExp('apps/' + slug + '/index\\.html');
  if (literalPattern.test(html)) return true;

  var slugAsString = new RegExp('[\'"`]' + slug + '[\'"`]');
  var dynamicSrcBuild = /apps\/['"`]?\s*\+|apps\/\$\{|apps\/['"`]\s*\+|['"`]apps\/['"`]/;
  return slugAsString.test(html) && dynamicSrcBuild.test(html);
}

// <meta name="robots" content="...noindex..."> の存在確認（属性順序は問わない）
function hasNoindexMeta(html) {
  var metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  return metaTags.some(function (tag) {
    var isRobots = /name\s*=\s*["']robots["']/i.test(tag);
    var hasNoindex = /content\s*=\s*["'][^"']*noindex[^"']*["']/i.test(tag);
    return isRobots && hasNoindex;
  });
}

// ファイル冒頭付近の <!-- ... --> コメントに「自動生成」「publish.js」の文言があるか
function hasGenComment(html) {
  var head = html.slice(0, 1000);
  var m = head.match(/<!--([\s\S]*?)-->/);
  if (!m) return false;
  return /自動生成/.test(m[1]) && /publish\.js/.test(m[1]);
}

// <script>...</script> のうち外部読込(src属性あり)・非JS用途(JSONテンプレ等)を除いて抽出
function extractInlineScripts(html) {
  var scripts = [];
  var re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  var nonJsTypes = [
    'application/json',
    'text/html',
    'text/template',
    'text/x-template',
    'application/ld+json',
    'text/x-handlebars-template'
  ];
  var m;
  while ((m = re.exec(html)) !== null) {
    var attrs = m[1] || '';
    var body = m[2] || '';
    if (/\bsrc\s*=/i.test(attrs)) continue; // 外部script（契約上CDN不使用のため通常は存在しない想定）
    var typeMatch = attrs.match(/type\s*=\s*["']([^"']+)["']/i);
    var type = typeMatch ? typeMatch[1].toLowerCase() : '';
    if (type && nonJsTypes.indexOf(type) !== -1) continue;
    scripts.push({ type: type, body: body });
  }
  return scripts;
}

// 抽出した<script>本文を一時ファイルへ書き出し `node --check` で構文検証
function checkScriptSyntax(scripts) {
  if (scripts.length === 0) {
    return { pass: false, detail: '<script>ブロックが見つからない（抽出処理の不備、または本体破損の疑い）' };
  }
  for (var i = 0; i < scripts.length; i++) {
    var s = scripts[i];
    var isModule = s.type === 'module';
    var ext = isModule ? '.mjs' : '.js';
    var tmpFile = path.join(
      os.tmpdir(),
      'tax-tools-verify-' + process.pid + '-' + Date.now() + '-' + i + ext
    );
    try {
      fs.writeFileSync(tmpFile, s.body, 'utf8');
      var result = cp.spawnSync(process.execPath, ['--check', tmpFile], { encoding: 'utf8' });
      if (result.status !== 0) {
        var msg = (result.stderr || String(result.error || '')).split('\n').slice(0, 3).join(' / ');
        return { pass: false, detail: 'script[' + i + '] 構文エラー: ' + msg };
      }
    } finally {
      try { fs.unlinkSync(tmpFile); } catch (e) { /* noop */ }
    }
  }
  return { pass: true, detail: scripts.length + '個の<script>ブロックが構文OK' };
}

// -------------------------------------------------------------------------
console.log('=== tax-tools 生成物検証 (test/verify.js) ===');
console.log('SITE_ROOT = ' + SITE_ROOT);
console.log('');

if (!fs.existsSync(SITE_ROOT) || !fs.existsSync(HOST_HTML_PATH)) {
  console.log('※ tax-tools/index.html がまだ存在しません。');
  console.log('  先に `node publish.js` を実行してから本スクリプトを実行してください。');
  console.log('  （このまま検証を続行し、未生成分はすべてNGとして記録します）');
  console.log('');
}

// -------------------------------------------------------------------------
// 1〜2. ホストページ index.html
// -------------------------------------------------------------------------
console.log('--- 1. ホストページ index.html の存在とタブ参照 ---');

var hostHtml = readText(HOST_HTML_PATH);
ok('index.html が存在する', hostHtml !== null, HOST_HTML_PATH);

APPS.forEach(function (app) {
  ok(
    'index.html が slug=' + app.slug + ' (' + app.title + ') への参照を含む',
    hostHtml !== null && hasSlugReference(hostHtml, app.slug),
    hostHtml === null ? 'index.html が読めない' : 'apps/' + app.slug + '/index.html への参照（リテラル or 動的組立）が見つからない'
  );
});

ok(
  'index.html に <iframe id="appFrame"> が存在する',
  hostHtml !== null && /<iframe[^>]*id\s*=\s*["']appFrame["']/i.test(hostHtml),
  hostHtml === null ? 'index.html が読めない' : 'iframe#appFrame が見つからない'
);

console.log('');
console.log('--- 2. noindex メタタグ (index.html) ---');
ok(
  'index.html に noindex メタタグが含まれる',
  hostHtml !== null && hasNoindexMeta(hostHtml),
  hostHtml === null ? 'index.html が読めない' : '<meta name="robots" content="...noindex...">が見つからない'
);

// -------------------------------------------------------------------------
// 3〜6. 各アプリの生成ファイル apps/{slug}/index.html
// -------------------------------------------------------------------------
APPS.forEach(function (app) {
  console.log('');
  console.log('--- ' + app.slug + ' (' + app.icon + ' ' + app.title + ') ---');

  var genPath = path.join(SITE_ROOT, 'apps', app.slug, 'index.html');
  var genHtml = readText(genPath);
  var genSize = statSizeOf(genPath);
  var origSize = statSizeOf(app.src);

  ok('3. 生成ファイルが存在する', genHtml !== null, genPath);
  ok('3. 元ファイルが存在する（サイズ比較の基準・' + app.src + '）', origSize !== null);

  if (genHtml !== null) {
    ok('3. 生成ファイルが空でない', genSize !== null && genSize > 0, 'size=' + genSize + 'B');

    if (origSize !== null && genSize !== null) {
      // publish.jsはコメント追加＋メタタグ追加のみを行う契約 → 生成物は必ず元ファイル以上のサイズになる
      ok(
        '3. 生成ファイルのサイズが元ファイル以上（コピー漏れ・空ファイル化なし）',
        genSize >= origSize,
        '生成=' + genSize + 'B / 元=' + origSize + 'B'
      );
    } else {
      ok('3. 生成ファイルのサイズが元ファイル以上（コピー漏れ・空ファイル化なし）', false, '元ファイルのサイズが取得できない');
    }

    ok('4. noindex メタタグを含む', hasNoindexMeta(genHtml));
    ok('6. 生成元コメント（自動生成／publish.js）を冒頭に含む', hasGenComment(genHtml));

    var scripts = extractInlineScripts(genHtml);
    var scriptResult = checkScriptSyntax(scripts);
    ok('5. <script>構文チェック（node --check相当）', scriptResult.pass, scriptResult.detail);
  } else {
    ok('3. 生成ファイルが空でない', false, 'ファイルが読めない');
    ok('3. 生成ファイルのサイズが元ファイル以上（コピー漏れ・空ファイル化なし）', false, 'ファイルが読めない');
    ok('4. noindex メタタグを含む', false, 'ファイルが読めない');
    ok('6. 生成元コメント（自動生成／publish.js）を冒頭に含む', false, 'ファイルが読めない');
    ok('5. <script>構文チェック（node --check相当）', false, 'ファイルが読めない');
  }
});

// -------------------------------------------------------------------------
// まとめ
// -------------------------------------------------------------------------
console.log('');
console.log('結果: ' + pass + '項目OK / ' + fail + '項目NG');
if (fail > 0) {
  process.exit(1);
}
