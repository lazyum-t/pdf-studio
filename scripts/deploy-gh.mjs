// GitHub CLI (gh) + GitHub Git Data API だけで git 未インストール環境から
// 1) リポジトリ作成  2) main(ソース) & gh-pages(dist/) へ1コミット一括公開  3) GitHub Pages 有効化
// を実行するデプロイスクリプト

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const OWNER = process.argv[2] || 'lazyum-t';
const REPO = process.argv[3] || 'pdf-studio';
const PROJECT_DIR = path.resolve(process.argv[4] || process.cwd());
const DIST_DIR = path.join(PROJECT_DIR, 'dist');

function gh(args, inputJson = null) {
  const opts = {
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  };
  if (inputJson !== null) {
    opts.input = typeof inputJson === 'string' ? inputJson : JSON.stringify(inputJson);
  }
  const out = execFileSync('gh', args, opts);
  return out.trim();
}

function ghApi(endpoint, method = 'GET', bodyObj = null) {
  const args = ['api', endpoint, '-X', method, '-H', 'Accept: application/vnd.github+json'];
  if (bodyObj !== null) {
    args.push('--input', '-');
  }
  const raw = gh(args, bodyObj);
  return raw ? JSON.parse(raw) : {};
}

function walkFiles(dir, baseDir, ignoreFn) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(baseDir, full).replace(/\\/g, '/');
    if (ignoreFn && ignoreFn(rel, entry)) continue;
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, baseDir, ignoreFn));
    } else if (entry.isFile()) {
      results.push({ full, rel });
    }
  }
  return results;
}

function ensureRepoExists() {
  try {
    ghApi(`repos/${OWNER}/${REPO}`, 'GET');
    console.log(`Repository ${OWNER}/${REPO} already exists.`);
  } catch {
    console.log(`Creating public repository ${OWNER}/${REPO}...`);
    ghApi('user/repos', 'POST', {
      name: REPO,
      description: 'Adobe Acrobat風 ブラウザ完結型 PDF 編集・変換・解析スタジオ (PDF Studio Pro)',
      homepage: `https://${OWNER}.github.io/${REPO}/`,
      private: false,
      auto_init: true,
    });
    // 初期化完了まで少し待機
    const end = Date.now() + 2500;
    while (Date.now() < end) {
      // wait
    }
  }
}

function pushFolderAsBranch(branchName, files, commitMessage) {
  console.log(`Uploading ${files.length} files to branch "${branchName}"...`);
  const treeEntries = [];

  for (const f of files) {
    const contentBase64 = fs.readFileSync(f.full).toString('base64');
    const blob = ghApi(`repos/${OWNER}/${REPO}/git/blobs`, 'POST', {
      content: contentBase64,
      encoding: 'base64',
    });
    treeEntries.push({
      path: f.rel,
      mode: '100644',
      type: 'blob',
      sha: blob.sha,
    });
  }

  // 既存ブランチの親コミットがあれば取得
  let parentSha = null;
  try {
    const ref = ghApi(`repos/${OWNER}/${REPO}/git/ref/heads/${branchName}`, 'GET');
    parentSha = ref.object?.sha || null;
  } catch {
    parentSha = null;
  }

  const tree = ghApi(`repos/${OWNER}/${REPO}/git/trees`, 'POST', {
    tree: treeEntries,
  });

  const commitBody = {
    message: commitMessage,
    tree: tree.sha,
  };
  if (parentSha) {
    commitBody.parents = [parentSha];
  }

  const commit = ghApi(`repos/${OWNER}/${REPO}/git/commits`, 'POST', commitBody);

  if (parentSha) {
    ghApi(`repos/${OWNER}/${REPO}/git/refs/heads/${branchName}`, 'PATCH', {
      sha: commit.sha,
      force: true,
    });
  } else {
    ghApi(`repos/${OWNER}/${REPO}/git/refs`, 'POST', {
      ref: `refs/heads/${branchName}`,
      sha: commit.sha,
    });
  }

  console.log(`Branch "${branchName}" updated -> ${commit.sha.slice(0, 7)}`);
}

function enableGitHubPages() {
  console.log('Enabling GitHub Pages on branch "gh-pages" (/)...');
  try {
    ghApi(`repos/${OWNER}/${REPO}/pages`, 'POST', {
      source: { branch: 'gh-pages', path: '/' },
    });
  } catch {
    ghApi(`repos/${OWNER}/${REPO}/pages`, 'PUT', {
      source: { branch: 'gh-pages', path: '/' },
    });
  }
  const info = ghApi(`repos/${OWNER}/${REPO}/pages`, 'GET');
  console.log(`GitHub Pages URL: ${info.html_url || `https://${OWNER}.github.io/${REPO}/`}`);
}

function main() {
  if (!fs.existsSync(DIST_DIR)) {
    throw new Error(`dist directory not found: ${DIST_DIR}`);
  }
  // GitHub Pages で Jekyll 処理をスキップする .nojekyll を配置
  fs.writeFileSync(path.join(DIST_DIR, '.nojekyll'), '');

  ensureRepoExists();

  // 1) main ブランチへソースコード一式をアップロード
  const srcFiles = walkFiles(PROJECT_DIR, PROJECT_DIR, (rel) => {
    return (
      rel === 'node_modules' ||
      rel.startsWith('node_modules/') ||
      rel === 'dist' ||
      rel.startsWith('dist/') ||
      rel === '.git' ||
      rel.startsWith('.git/')
    );
  });
  pushFolderAsBranch('main', srcFiles, 'Initial release: PDF Studio Pro source code');

  // 2) gh-pages ブランチへ dist/（自動更新組込済み）をアップロード
  const distFiles = walkFiles(DIST_DIR, DIST_DIR);
  pushFolderAsBranch('gh-pages', distFiles, 'Deploy PDF Studio Pro to GitHub Pages');

  // 3) GitHub Pages を有効化
  enableGitHubPages();

  console.log(JSON.stringify({
    status: 'published',
    repoUrl: `https://github.com/${OWNER}/${REPO}`,
    pagesUrl: `https://${OWNER}.github.io/${REPO}/`,
  }));
}

main();
