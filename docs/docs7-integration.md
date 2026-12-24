# Fumapress / Docs7 連携

確認日: 2026-10-28。Windows ホスト、Node 26.12.1、pnpm 12.15.0。

## 構成

`src/plugins/docs7/` はこのリポジトリ独自のローカルプラグイン。
`@fumapress/mintlify` の設定読み込みとレイアウト変換の設計を参考にした（Fumapress 1.x 時点）。
2026-11-14 に Fumapress 2.0.2 へ移行し、`Plugin` の `head` / `layoutProps` / `providerProps` /
`configureLoader` フックへ書き換えた（後述「Fumapress 2 への移行」）。
同パッケージは依存として追加していない。

原本は一つだけ持つ:

- `content/docs.json`: サイト名、色、ナビゲーション、言語など
- `content/*.mdx`: 日本語（既定言語）のページ
- `content/en/*.mdx`: 英語のページ。日本語と同じファイル名で対応させる
- `content/style.css`: トップのアイコンリンクと、技術スタック・作品カードの共通スタイル
- 公開ページはトップ、プロフィール、Blog一覧、Scrap一覧の4ページ × 2言語。
  Blog は `content/blog/` の記事を一覧に表示し、`/blog/<slug>` に記事ページを生成する
  （一覧は `pnpm blog:index` の生成物）。Scrap は GitHub Issue の同期結果を一覧に表示し、
  個別スレッドを `/scraps/<node_id>` に生成する。確認用ページは削除済み。

Fumapress は `press.config.tsx` の `docs7Plugin(config)` と、`astro.config.mjs` の
`press({ components: "./src/plugins/docs7/mdx.ts" })` を通して読む。
Docs7 は `content/` をプロジェクトルートとして、そのまま読む。
生成ファイルのコピーやシンボリックリンクは使わない。
Docs7 レンダラー 0.1.61 がコンテンツ内の CSS を収集し、`style.css` を優先して
読み込むことを配布ソースと開発サーバーで確認した。
Fumapress は `src/app.css` から同じファイルを import する。
Docs7 上で Fumapress の React サーバーや GitHub 同期コードを動かす構成ではない。

## 起動

```sh
pnpm install --frozen-lockfile
pnpm dev
```

別のターミナルで Docs7 を起動する:

```sh
pnpm docs7:dev
```

Docs7 は `http://localhost:3333`、トップページは `/`、プロフィールは `/about`。
CLI はローカル依存 `@upstash/docs7@0.1.15` を `node` から直接呼ぶ。
`docs7.env` の `DOCS7_RENDERER_VERSION=0.1.61` でプレビューのレンダラーを固定した。
初回は CLI が公式の署名付きレンダラーをダウンロードするため、ネットワーク接続が必要。
既存の環境変数は Node の `--env-file` より優先するので、意図的なバージョン上書きは可能。
Fumapress の開発サーバーは `content/docs.json` の変更で再起動する。

## 対応する設定

このプラグインは Docs7 の全 JSON Schema を再実装していない。
公式 [Docs7 Schema](https://context7.com/schema/docs7.json) にある設定のうち、下記の共通部分に限定する。
未対応キーは Zod の strict schema でエラーにし、読み捨てない。

| キー | Fumapress への対応 |
| --- | --- |
| `$schema` | Docs7 のスキーマ URL を受け付ける |
| `name` | サイト名・ナビゲーションタイトル |
| `theme` | `mint` のみ受け付ける。Fumapress の見た目が Mintlify と同一になる意味ではない |
| `colors.primary`, `colors.light`, `colors.dark` | Fumadocs のプライマリー色。6桁の hex 色のみ |
| `appearance.default` | `light` / `dark` / `system` |
| `appearance.strict` | テーマ固定と切替ボタン非表示。strict の場合は light / dark を指定 |
| `navigation.groups` | 設定順のサイドバー。入れ子の `{ group, pages }` に対応 |

ページは `content/` 相対の拡張子なしパスで指定する。例: `index`, `posts/hello`。
存在しないページ、重複参照、ルート外のパスはエラーになる。
ナビゲーションは表示順の設定であり、アクセス制御ではない。
ナビゲーション外の MDX が非公開になるとは扱わない。
公開の可否は `content/.docs7ignore` で決める（後述「公開ゲート」）。

ナビゲーションは `groups`（セクション見出し付き）、`pages`（見出しなしの一覧）、
`languages`（言語ごとの一覧）に対応する。`languages` では `default: true` を1つだけ指定する。
英語ページは `en/` を含むパス（例: `en/about`）で列挙する。Docs7 ローカルプレビューで確認済み。

タブ・バージョン・productGroups を持つナビゲーション、外部リンクのナビゲーション、
footer / logo / redirects / integrations / filterSidebar 等の設定、
`seo.indexing` 以外の SEO 設定、JSON `$ref` 分割は未対応。
必要になったら Docs7 の実仕様を確認して追加する。

`navbar.links` は Fumapress のヘッダーリンクに読み替え、`icons.library`・グループの `icon`・
`seo.indexing` は Docs7 側の表示と配信設定として受け取る（Fumapress は自前のアイコンとサイトマップを使う）。

## 対応する MDX

標準 Markdown と通常のコードブロックに加え、以下を `docs7Mdx()` が Fumadocs / HTML に変換する。
表の props と `children` のみ対応する。未対応 props はエラーにする。

| コンポーネント | 対応する props / 挙動 |
| --- | --- |
| `Note`, `Info`, `Tip`, `Warning`, `Check`, `Success`, `Danger` | children のみ。それぞれ info / idea / warn / success / error の Callout |
| `Callout` | children のみ。標準の info 表示 |
| `Tabs` / `Tab` | `Tab.title`。空や重複のないタイトルを指定。Fumadocs のタブに変換 |
| `AccordionGroup` / `Accordion` | `title`, `description`, `defaultOpen`。ネイティブ details / summary |
| `Steps` / `Step` | `Step.title`。Fumadocs Steps と見出しに変換 |
| `Card` | `title`, `href`。本文を保持したリンクカード |
| `Columns` / `CardGroup` | `cols` (1〜4、既定2)。狭い画面では1列。CardGroup は Docs7 のレガシー別名 |
| `Column` | children のみ |

アイコン指定、Callout の色・emoji・type、Tab の icon、Card の画像・CTA、Step の
stepNumber / titleSize 等は未対応。`CodeGroup`, API フィールド、Mermaid、数式、独自 React import、
snippets 等も、このプラグインが保証する共通コンテンツには含めない。
Fumapress だけのコンポーネントを記事に使うと、Docs7 で表示できるとは限らない。
同じ内容を読めることを目標とし、見た目や機能の完全一致は保証しない。

## GitHub と Docs7 の公開設定

2026-10-29 に Linux の Docs7 CLI から Personal teamspace にログインし、本番公開を完了した。

- 公開 URL: https://merino-dev.docs7.io （初回公開後に slug を `merino-dev` へ変更）
- 公開対象: `content/` の設定、MDX、スタイルシート。
  トップ / プロフィール / Blog / Scrap の4ページを配置し、main への push で反映する。
- `whoami` がログイン済み、CLI が `Your site is live`、管理画面が `Succeeded` になったことを確認。
- 初回公開時は `/` と `/compatibility` を確認。その後、利用者の指定で自己紹介1ページに変更。

同日、Context7 GitHub App を対象リポジトリ1件に限定してインストールし、既存サイトに接続した。
自動デプロイの設定値:

- Repository: `kotarotaniguchi0523/blog-2026`
- Production branch: `main`
- Documentation directory: **`content`**（リポジトリのルートではない）

Docs7 の GitHub 連携が push 時の production build と PR preview を担当する。
接続時に GitHub の `main` のコミット `a516cbd` を取得した初回ビルドが成功し、
管理画面が `Live`、ログが `Your site is live at https://blog-2026.docs7.io` になったことを確認した。
その後 `42b742a` の push による自動デプロイも `Live` になることを確認。PR プレビューは未検証。
この連携のために Fumapress のビルドや任意の React サーバーを Docs7 に登録しない。
ソースの push と、Docs7 の GitHub App 登録・サイト連携は別の操作となる。

Context7 への掲載も Docs7 管理画面から登録済み。公開ライブラリの URL は
https://context7.com/kotarotaniguchi0523/blog-2026 。初回解析は非同期で行われ、
以降は本番ビルドの完了に合わせて更新される。

CLI でプレビューを公開する場合は、利用者が認証してから実行する:

```sh
pnpm docs7:login
pnpm docs7:whoami
pnpm docs7:preview
```

GitHub 接続後の本番更新は `main` へ push して行う。CLI アップロードは拒否されることを確認した:

```sh
This site now deploys from GitHub. Push to the connected repository to deploy it.
```

初回の CLI 公開では `--slug blog-2026` を指定し、GitHub 接続後に管理画面で `merino-dev` へ変更した。
認証情報は Linux ホームの `~/.config/docs7/credentials.json` に保存され、リポジトリには含めない。

`docs7:preview` は外部にサイトを作る操作。ローカルの動作確認では実行しない。
`.docs7/project.json` は CLI がサイトを作成・リンクしたときの記録であり、
GitHub 連携の設定を代替しない。必要なローカル記録を CLI が作るため、手書きしない。

## 公開ゲート（`content/.docs7ignore`）

2026-11-23 確認。Docs7 のアップロード対象は `content/.docs7ignore` で決まる。Docs7 はドキュメント
ルート（= `content/`）の `.docs7ignore` と `.mintignore` を `ignore` パッケージの gitignore 構文として
読み、一致するパスをアーカイブから外す。dotfile は原則として除外されるが、`.docs7ignore` /
`.mintignore` / `.gitignore` はアップロード対象に残る（`@upstash/docs7@0.1.12` の
`src/source-archive.mjs` で確認）。

- 公開判定は MDX の frontmatter `status`。`published` 以外（未指定を含む）は `draft`。
- `pnpm docs7:ignore`（`scripts/docs7-ignore.ts`）が `content/**/*.mdx` の frontmatter を読み、
  `draft` のパスをソートして `content/.docs7ignore` を生成する。手で編集せず、`status` を
  変えたら同じ変更で生成し直してコミットする。
- `pnpm docs7:ignore --check` は書き込まずに差分を表示して終了コード 1 を返す。
  `tests/content/docs7-ignore.test.ts` がコミット済みファイルと実コンテンツの一致を検証する。
- Docs7 のナビゲーション（`docs.json`）は公開判定ではない。ナビゲーション外の MDX もパスで
  配信されるため、「ナビゲーションに無いから非公開」とは扱わない。逆に `draft` のページを
  ナビゲーションに書くと、アップロードされない 404 ページになる。生成スクリプトはその参照を
  エラーにし、Fumapress のビルドも `Navigation page not found` で失敗する。
- Fumapress / Astro 側は `src/content/publication.ts` の `publishedOnly()` がローダーの
  データストアを包み、`draft` のエントリを捨てる。ローカルのビルドとページツリーに `draft` は
  現れない（`pnpm build` で確認）。

## 検証と制約

- 設定の変換、不正・未対応設定、存在しないページ、PR取得層を含むテストを `pnpm test` で実行。
- `pnpm run types:check` と `pnpm build` を実行。
- 実際の Docs7 0.1.61 と Fumapress 1.6.2 を起動し、`/` と `/compatibility` の HTTP 応答を確認。
  共通コンテンツと両方のタブ名が HTML にあることを確認。ブラウザー操作・見た目の一致は未検証。
- Fumapress ビルドには既存の `::highlight` CSS 警告と `site.baseUrl` 未設定警告がある。
  Docs7 の公開 URL は上記のとおり。Fumapress の `site.baseUrl` は別途未設定。
- 自己紹介の改修では Docs7 開発サーバーをブラウザーで確認。
  デスクトップ・幅390px・明暗テーマで表示を確認し、8個のアイコンが32×32px、
  枠が48×48pxで中央に配置され、表の全セルが中央揃えであることを計測した。
- 2026-10-29 に開発環境を Linux SBX (Node 22.23.3) へ切り替えた。
  `corepack pnpm install --force --frozen-lockfile` で Linux 用依存を再配置し、
  退避された旧 Windows 依存を削除。Linux で16テスト・型チェック・Knip・ビルドが成功。
  その後 CLI によるリモート本番デプロイと公開2ページの本文を確認。
- Docs7 の source repository (`upstash/docs7`) は確認時の公開 API で404だった。
  公開ドキュメント・スキーマ・npm 配布済み CLI・実行したレンダラーで確認した。

`@upstash/docs7@0.1.12` の npm メタデータには Trusted Publisher の記録があるが、
provenance の記録はない。CLI のソースはダウンロード時の SHA-256 と Ed25519 署名検証を実装している。
これを npm パッケージの provenance があることと混同しない。

## 参照

- [参考にした Mintlify プラグイン](https://github.com/fuma-nama/fumapress/blob/main/packages/mintlify/src/index.tsx)
- [Mintlify 設定読み込み](https://github.com/fuma-nama/fumapress/blob/main/packages/mintlify/src/read-config.ts)
- [Docs7 Quickstart](https://context7.com/docs/docs7/quickstart)
- [Docs7 CLI](https://context7.com/docs/docs7/cli)
- [Docs7 configuration](https://context7.com/docs/docs7/configuration)
- [Docs7 component documentation source](https://github.com/upstash/context7/tree/master/docs/docs7/components)
- [採用した Docs7 CLI の公開記録](https://registry.npmjs.org/@upstash/docs7/0.1.12)

## Fumapress 2 への移行

確認日: 2026-11-14。[公式の移行ガイド](https://press.fumadocs.dev/docs/migrate/v2)、
[リリースノート](https://github.com/fuma-nama/fumapress/releases)、導入した `fumapress` 2.0.2 /
`@fumapress/core` の型定義と配布ソースで確認。

| 1.x | 2.0（このリポジトリでの対応） |
| --- | --- |
| `defineConfig({ content, i18n, ... })` | `createPress(content, { i18n }).plugins(...)` → `app.config({ site, head })` |
| `.adapters(docs7Mdx())`、`createRelativeLink()` | `press({ components })` に MDX コンポーネントのモジュールを渡す。相対リンクは Fumapress が解決 |
| `fumapress/adapters/mdx/schema` | `fumapress/schema` |
| `meta.root()`（JSX） | `head`（`{ tag, attrs }` の配列。属性は HTML 名 `crossorigin`） |
| `PressPlugin` / `AppContext` | `Plugin` / `Context` |
| `this.siteConfig.name = ...` | `siteConfig` は読み取り専用。`press.config.tsx` で `site.name` に docs.json の `name` を渡す |
| `interceptRootMeta`（テーマ CSS） | `head()` で `<style data-docs7-theme>` を返す |
| `this.defaultLayoutProps` の上書き | `layoutProps()`。配列（`links`）は他の提供元と連結される |
| `this.data['core:provider']` | `providerProps()` |
| `this.data['core:*-layout']` の `tree` 差し替え | `configureLoader()` で Fumadocs のローダープラグインを追加し、`transformPageTree.root` で差し替え |

ページツリーの差し替えで確認した挙動:

- `parser: "dir"` の英語ツリーでは、ノードの `$ref` が言語ディレクトリを除いた `index.mdx` になる。
  照合は両側から拡張子とその言語のディレクトリ（`en/`）を除いた完全なパスで行う（`setup` が `guides/setup` に一致しない）。
  既定言語以外の docs.json の値は `en/` から始まらなければ例外（Docs7 の仕様に合わせる）。
  同じページを指す重複指定と、同じパスに解決される2つのソースも例外にする。
- docs.json に載っていないページは、差し替えたツリーの `fallback` に残す。Fumadocs UI は `fallback` から
  現在ページのサイドバー範囲と前後ページを探すため（`fumadocs-ui/dist/contexts/tree.js`）。
- Fumadocs は変換後に独自の `fallback`（生成ツリーが使わなかったページ）を代入して上書きするため、
  `configureLoader()` で `pageTree.generateFallback: false` を返す。ただし Fumapress core は `createPress()` が
  同じキーを設定すると、プラグインの値を黙って無視する。その場合に備え、変換は Fumadocs 独自の
  フォールバック（`generateFallback: false` かつ `idPrefix` が `fallback`）をそのまま返す。
- Fumapress 2 は Node.js 24 以上が必要（`package.json` の `engines` と `.node-version` は既に 24 系）。
  `fumadocs-core` / Base UI 版 `fumadocs-ui` 16.18.3 以上、`fumadocs-mdx` 15.5.3 以上、React 19.3.1 以上、Vite 8.3.6 以上。
- 既定プリセット（sitemap / robots / llms.txt / RSS / FlexSearch / Takumi OG 画像）は 1.x と同様に有効のまま。
  `linkValidationPlugin()` はプリセット外なので `.plugins()` に残す。

検証: Node 24.15.0 で `pnpm test`（20件）、`pnpm types:check`、`pnpm knip`、`pnpm build`（静的生成 43 ファイル）、
`pnpm dev` で `/`・`/en/about`・`/blog` の 200 応答と英語サイドバーのリンクを確認。
Studio と Docs7 プレビューはこの移行の範囲外（`content/` は変更していない）で、未確認。

## Astro への移行

確認日: 2026-11-14。[Fumapress on Astro](https://press.fumadocs.dev/docs/astro)、
[手動インストール](https://press.fumadocs.dev/docs/astro/manual-installation)、[Content](https://press.fumadocs.dev/docs/astro/content)、
`create-fumapress` 0.1.25 の Astro テンプレート、導入した `@fumapress/astro` 0.1.0 / `@fumadocs/astro` 0.2.2 の型定義とソースで確認。

| Waku（`fumapress`） | Astro（`@fumapress/astro`） |
| --- | --- |
| `vite.config.ts` の `press({ components })` と `fumadocsMdx()` | `astro.config.mjs` の `press({ collections, components, lastModified, includeProcessedMarkdown })` |
| `fumadocs-mdx/macro` の `defineDocs()` | `src/content.config.ts` の `pageLoader()` / `metaLoader()` と `toFumadocsSource()` |
| `createPress` / `linkValidationPlugin` / 型（`fumapress`） | `@fumapress/astro/config` / `@fumapress/astro/plugins/link-validation` |
| `site.baseUrl` | Astro の `site` |
| `fumapress/css/preset.css` | `@fumapress/astro/css/preset.css`（`src/app.css` を Fumapress が読む） |
| `docs7ConfigWatch()`（Vite の `server.restart()`） | Astro インテグレーションの `addWatchFile` |
| `fumapress dev` / `build` / `start` | `astro dev` / `build` / `preview`。型検査は `astro sync` の後に `tsc` |

確認した挙動・制約:

- fumadocs-core 16.19.0 は `fumadocs-core/mdx-plugins/remark-show` から `createShowContext` を削除した
  （16.18.4 にはある。fuma-nama/fumadocs#3804 前後の変更とみられる）。`@fumadocs/astro` 0.2.x が使う
  `@fumadocs/satteri` 0.7.x はこれを import するため、16.19.0 と組み合わせるとビルドが
  「does not provide an export named 'createShowContext'」で失敗する。
- 同じ日（2026-11-11）に公開された `@fumadocs/astro` 0.3.0 / `@fumadocs/satteri` 0.8.0 はこの関数を使わない。
  一方、公開済みの `@fumapress/astro` 0.1.0 の peer は `@fumadocs/astro` ^0.2.1 のまま。上流 main では
  fuma-nama/fumapress@20c5476（2026-11-12 "chore: bump deps"）で peer が `@fumadocs/astro` ^0.3.0、
  `fumadocs-core` / `fumadocs-ui` ^16.19.0 に更新済みだが、確認時点で npm には未リリース（version は 0.1.0 のまま）。
  上流に同じ問題の issue は無く、修正済みのため issue は立てていない。
- ダウングレードはしない方針のため、fumadocs-core / Base UI 版 fumadocs-ui 16.19.0 と `@fumadocs/astro` 0.3.0 を使い、
  peer の不一致は `pnpm-workspace.yaml` の `peerDependencyRules.allowedVersions` に理由付きで許可した。
  `@fumapress/astro` が `@fumadocs/astro` から使うのは既定エクスポート（`fumadocs()`）と `NoProcessedMarkdownError` だけで、
  0.3.0 にも同じ形で存在する。ビルド・開発サーバー・ブラウザでのハイドレーション（コンソールエラー 0）を確認した。
  20c5476 を含む `@fumapress/astro` がリリースされたら、更新してこの例外を削除する。
- 2026-12-24 に `@fumapress/astro` 0.3.0、`@fumadocs/astro` 0.5.0、fumadocs-core / Base UI 版 fumadocs-ui 17.0.4 へ
  更新した。peer が一致するようになったため、`peerDependencyRules` の例外を削除した。全ページの本文が更新前と
  同じことをビルド結果で確認した（`llms.txt` のリンクは `.md` 付きの URL に変わった）。ヘッドレス Chromium で
  トップ・プロフィール・Blog・Scrap の表示が更新前と同じこと、コンソールエラーが出ないこと、検索が動くことも確認した。
- `metaLoader()` は `content/` の `**/*.{json,yaml}` をすべて読むため、Docs7 の `docs.json` も Fumadocs の
  メタファイルとして渡ってしまう。`press.config.tsx` で `meta.json` だけに絞る。
- MDX の本文は React の island になり、ブラウザでもハイドレートされる（コンポーネントの props はシリアライズ可能であること）。
- Astro 7 の `astro dev` はエージェント環境ではバックグラウンドで起動し、ログは `astro dev logs`、停止は `astro dev stop`。
- pnpm の `minimumReleaseAge` により、新しい Astro 関連パッケージは pnpm が `pnpm-workspace.yaml` の
  `minimumReleaseAgeExclude` に追加した（`astro@7.4.12`、`@astrojs/react@7.1.9` など）。待機期間を過ぎた版なので、
  2026-12-24 の更新で削除した。
- Docs7 側は `content/` をそのまま読むため、この移行の影響を受けない。

検証: Node 24.15.0 で `pnpm test`（21件）、`pnpm types:check`（`astro sync` + `tsc`）、`pnpm knip`、`pnpm build`（9ページ、
`.md` / OG 画像 / sitemap / RSS / llms.txt / 言語別ページツリー JSON を生成）。`<html lang>` は `/en` 配下で `en` になった。
`pnpm dev` で `/`・`/en`・`/en/about`・`/blog` の 200 応答、`docs.json` の変更でサーバーが再起動し `og:site_name` が更新されることを確認。
Studio（`pnpm editor`）と Docs7 プレビューは未確認。
