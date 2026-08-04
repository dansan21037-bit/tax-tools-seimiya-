#!/usr/bin/env node
/* =========================================================================
 * tax-tools 統合ダッシュボード - publish.js
 * =========================================================================
 * 5つの単一HTMLシミュレーター（元ファイル）を読み込み、
 *   1) <head> 内に <meta name="robots" content="noindex,nofollow"> を挿入
 *   2) ファイル冒頭に自動生成コメントを挿入
 * の2点だけを機械的に適用したうえで、
 *   apps/{slug}/index.html
 * へ書き出す。アプリ本体（計算ロジック等）は一切変更しない。
 *
 * 使い方:
 *   node publish.js
 *
 * 冪等性:
 *   ・毎回「元ファイル（このスクリプトのTARGETSに書かれた絶対パス）」を
 *     直接読み込んで変換するため、生成物(apps/配下)を読み返すことはない。
 *     元ファイルが変わらない限り、何度実行しても同じ内容が書き出される。
 *   ・念のため、変換処理そのものも冪等になるよう防御的に実装している。
 *       - noindexメタタグ: 挿入前に <head> 内（というより文書全体）を
 *         正規表現で走査し、name="robots" の <meta> が既に存在する場合は
 *         挿入をスキップする（重複挿入防止）。
 *       - 自動生成コメント: 変換後の文字列の先頭（BOMを除く）が既に
 *         この自動生成コメントで始まっている場合は追加しない。
 *     これにより、万一このスクリプトを2回連続で実行しても、
 *     あるいは将来的に生成物を読み込むよう変更されても、
 *     noindexタグや生成コメントが二重に挿入されることはない。
 *
 * このファイルの直接編集は問題ないが、apps/{slug}/index.html（生成物）は
 * 直接編集しないこと。修正は元ファイル側で行い、本スクリプトを再実行する。
 * ========================================================================= */

'use strict';

var fs = require('fs');
var path = require('path');

// -------------------------------------------------------------------------
// 反映対象アプリ（5件・タブ表示順固定）
// slug / タブ表示名 / アイコン絵文字 / 元ファイルの絶対パス は変更しないこと
// -------------------------------------------------------------------------
var TARGETS = [
  {
    slug: 'hojinnari-hikaku',
    title: '法人成り比較',
    icon: '🏢',
    srcPath: 'C:\\Users\\toppi\\Desktop\\会計事務所用(claudcode)\\法人成り、個人事業主+法人、個人事業主　比較\\法人成り比較シミュレーション.html'
  },
  {
    slug: 'yakuin',
    title: '役員報酬・法人税',
    icon: '👔',
    srcPath: 'C:\\Users\\toppi\\Desktop\\会計事務所用(claudcode)\\役員報酬　シミュレーション\\役員報酬シミュレーター.html'
  },
  {
    slug: 'zeikin-shaho',
    title: '個人の税金・社保',
    icon: '💴',
    srcPath: 'C:\\Users\\toppi\\Desktop\\claudecode\\税金社保計算シミュ\\tax-simulator.html'
  },
  {
    slug: 'setsubi',
    title: '設備投資 税制選択',
    icon: '🏭',
    srcPath: 'C:\\Users\\toppi\\Desktop\\会計事務所用(claudcode)\\一括償却と税額控除比較\\設備投資_税制選択シミュレーター.html'
  },
  {
    slug: 'mochikabu',
    title: '持株会社・相続対策',
    icon: '🏛',
    srcPath: 'C:\\Users\\toppi\\Desktop\\会計事務所用(claudcode)\\資産管理法人シミュレーション\\index.html'
  }
];

var SITE_ROOT = __dirname;
var APPS_DIR = path.join(SITE_ROOT, 'apps');

var ROBOTS_META_TAG = '<meta name="robots" content="noindex,nofollow">';
var GENERATED_COMMENT =
  '<!-- 自動生成: publish.js により元ファイルから生成。直接この生成物を編集しないこと。修正は元ファイル側で行いnode publish.jsを再実行する -->';

// 既存の robots メタタグ（大文字小文字・属性順・引用符違いを許容して検出）
var ROBOTS_META_DETECT_RE = /<meta\b[^>]*\bname\s*=\s*["']robots["'][^>]*>/i;
var HEAD_OPEN_TAG_RE = /<head[^>]*>/i;

// -------------------------------------------------------------------------
// <head> 内へ noindex メタタグを挿入する（既に存在すれば何もしない）
// 戻り値: { html, headFound, inserted }
// -------------------------------------------------------------------------
function insertRobotsMeta(html) {
  if (ROBOTS_META_DETECT_RE.test(html)) {
    // 既にrobotsメタタグが存在する → 重複挿入防止のためスキップ
    return { html: html, headFound: true, inserted: false };
  }

  var headMatch = html.match(HEAD_OPEN_TAG_RE);
  if (!headMatch) {
    return { html: html, headFound: false, inserted: false };
  }

  var insertAt = headMatch.index + headMatch[0].length;
  var newHtml = html.slice(0, insertAt) + '\n' + ROBOTS_META_TAG + html.slice(insertAt);
  return { html: newHtml, headFound: true, inserted: true };
}

// -------------------------------------------------------------------------
// ファイル冒頭に自動生成コメントを挿入する（既に付与済みなら何もしない）
// 先頭のBOM(あれば)は保持したまま、その直後にコメントを挿入する。
// 戻り値: { html, inserted }
// -------------------------------------------------------------------------
function addGeneratedComment(html) {
  var bom = '';
  var body = html;
  if (body.charCodeAt(0) === 0xFEFF) {
    bom = body.charAt(0);
    body = body.slice(1);
  }

  if (body.indexOf(GENERATED_COMMENT) === 0) {
    // 既に生成コメントが先頭にある → 重複挿入防止のためスキップ
    return { html: bom + body, inserted: false };
  }

  return { html: bom + GENERATED_COMMENT + '\n' + body, inserted: true };
}

// -------------------------------------------------------------------------
// 1アプリ分の処理
// -------------------------------------------------------------------------
function processOne(target) {
  var label = target.slug + '（' + target.title + '）';

  if (!fs.existsSync(target.srcPath)) {
    console.log('[エラー] ' + label + ' : 元ファイルが見つかりません → ' + target.srcPath);
    console.log('         このアプリの生成をスキップし、他のアプリの処理を続行します。');
    return { slug: target.slug, status: 'error', reason: 'missing-file' };
  }

  var raw;
  try {
    raw = fs.readFileSync(target.srcPath, 'utf8');
  } catch (e) {
    console.log('[エラー] ' + label + ' : 元ファイルの読み込みに失敗しました → ' + e.message);
    return { slug: target.slug, status: 'error', reason: 'read-failed' };
  }

  var robotsResult = insertRobotsMeta(raw);
  if (!robotsResult.headFound) {
    console.log('[エラー] ' + label + ' : <head> タグが見つからないため noindex メタタグを挿入できません。スキップします。');
    return { slug: target.slug, status: 'error', reason: 'no-head' };
  }

  var commentResult = addGeneratedComment(robotsResult.html);
  var outDir = path.join(APPS_DIR, target.slug);
  var outPath = path.join(outDir, 'index.html');

  try {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outPath, commentResult.html, 'utf8');
  } catch (e) {
    console.log('[エラー] ' + label + ' : 書き込みに失敗しました → ' + e.message);
    return { slug: target.slug, status: 'error', reason: 'write-failed' };
  }

  var note = [];
  if (!robotsResult.inserted) note.push('noindexは元ファイルに既存のため追加なし');
  if (!commentResult.inserted) note.push('生成コメントは既に付与済みのため追加なし');
  var noteText = note.length ? '（' + note.join(' / ') + '）' : '';

  console.log('[反映] ' + label + ' → ' + outPath + noteText);
  return { slug: target.slug, status: 'ok' };
}

// -------------------------------------------------------------------------
// メイン
// -------------------------------------------------------------------------
function main() {
  console.log('=== tax-tools publish.js ===');
  console.log('サイトルート: ' + SITE_ROOT);
  console.log('対象: ' + TARGETS.length + '件');
  console.log('');

  var results = TARGETS.map(processOne);

  var okCount = results.filter(function (r) { return r.status === 'ok'; }).length;
  var errorCount = results.filter(function (r) { return r.status === 'error'; }).length;

  console.log('');
  console.log('結果: 反映 ' + okCount + '件 / エラー ' + errorCount + '件');

  if (errorCount > 0) {
    console.log('→ エラーが発生した元ファイルを確認し、修正後に node publish.js を再実行してください。');
    process.exitCode = 1;
  } else {
    console.log('→ すべてのアプリを正常に反映しました。');
  }
}

main();
