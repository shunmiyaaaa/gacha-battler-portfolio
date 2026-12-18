# 対戦型カードゲームの開発事例｜Terraform・自動テスト・GitHub Actions

[![CI](https://github.com/shunmiyaaaa/engineering-portfolio/actions/workflows/ci.yml/badge.svg)](https://github.com/shunmiyaaaa/engineering-portfolio/actions/workflows/ci.yml)

スマホで遊べる1対1のカードゲームを題材に、学習クイズの出題設定、静的ファイルの配信、対戦の公平性を守るテスト、CIでのテスト選択を紹介します。

| 課題 | 設計と検証方法 |
| --- | --- |
| 対戦で出題するクイズのテーマを自分で選びたい | [学習ジャンルの設定画面と出題の仕組み](#学習クイズの出題設定) |
| 配信用のファイルだけをS3から読み出したい | [Terraform構成](terraform/main.tf) と [AWSをモックしたテスト2件](terraform/tests/static.tftest.hcl) |
| 再読み込みで持ち時間が延びたり、時間切れの処理が重複したりしないか | [Node.jsの境界値テストとPlaywrightの再開テスト](tests/README.md) |
| 観戦者に対戦中の手札が漏れないか | [本人・対戦相手・観戦者の表示データを比較するテスト](tests/README.md#3-交換したカードが観戦者のログに出ないか) |
| 差分取得に失敗しても検証漏れを防ぎたい | [GitHub Actions](.github/workflows/ci.yml) と [差分判定のテスト3件](ci/scope.test.cjs) |

対戦テスト3件はゲーム本体に依存するため、実際のテストコードと設計意図を閲覧用に掲載しています。Terraformと差分判定のテストはこのリポジトリだけで実行できます。

## 学習クイズの出題設定

プロフィールの「学習ジャンル」で、次の対戦に出すクイズのテーマを選べます。たとえば、AWSの資格試験に向けて「AWS SAA」を登録すると、クイズスキルを持つキャラクターで、サーバーに接続したCPU戦やオンライン対戦中に復習できます。

<p align="center">
  <img src="docs/images/quiz-settings.png" width="288" alt="学習ジャンルの設定画面。次の対戦に aws saa を選択し、8問を保存済み。補充ボタンと新しいジャンルの入力欄がある。">
</p>

1. **問題を準備する** — 「新しいジャンル」にテーマを入力して「問題を準備」を押すと、AIが4択問題を一度に8問生成します。
2. **保存・補充する** — 最大5ジャンルを保存でき、「補充」で1ジャンルあたり最大32問まで増やせます。
3. **次の対戦で使う** — 保存したジャンルから1つを選びます。対戦開始時にサーバーが出題内容を固定するため、途中で設定を変えても進行中の試合には影響しません。

**対戦中にAIの応答を待たせない工夫**として、問題生成はプロフィール画面で済ませます。保存前に問題文や選択肢に重複がないこと、正解が1つだけであることを検証します。対戦中は保存済みの問題を使い、同じ試合で同じ問題を繰り返しません。

## CloudFrontから非公開のS3にアクセスする

```mermaid
flowchart LR
    A[ブラウザ] -->|HTTPS| B[CloudFront]
    B -->|OACによる署名付きリクエスト| C[非公開のS3バケット]
```

S3のパブリックアクセスをすべてブロックし、CloudFrontのOrigin Access Control（OAC）でリクエストに署名します。バケットポリシーでは対象ディストリビューションのARNを指定し、次のパスへの読み取りだけを許可します。

| パス | 用途 |
| --- | --- |
| `index.html` | ゲームの入口 |
| `assets/*` | ビルドしたスクリプトや画像 |
| `health.json` | 配信の疎通確認 |

元のTerraformから静的配信部分を切り出し、独自ドメイン、オンライン対戦用のルーティング、運用環境の設定を除きました。[レスポンスヘッダー](terraform/security-headers.tf)も静的配信向けに調整しています。

## 配信権限の変更をテストで検出する

公開例に合わせて次の2件を作成しました。

- **private_origin** は計画段階で、S3の公開ブロック、ACLの無効化、HTTPSへの転送、署名設定を確認します。
- **read_scope** はモックで生成したIDを使い、OACとヘッダー設定の関連付け、バケットポリシーの許可範囲を確認します。

例えば、`main.tf` の `site_object_paths` で `assets/*` を `*` に変更すると、配信用のディレクトリ以外も読み取り対象になります。この変更を加えたコピーで `read_scope` が失敗することを確認しました。

## GitHub Actionsでの検証

[公開用のワークフロー](.github/workflows/ci.yml)は、mainへのpush、プルリクエスト、手動実行で動きます。Terraformの検証とNode.jsのテストを並列で実行します。リポジトリの読み取り権限だけを使い、AWSへのデプロイは行いません。

ゲーム本体の開発では、変更したファイルに応じて実行するテストを選びます。[判定処理](ci/scope.cjs)と[単体テスト](ci/scope.test.cjs)は開発用リポジトリから抜粋しました。

- **直前のCIがキャンセルされた場合**も変更を取りこぼさないよう、mainへのpushでは最後にCIが成功したコミットから比較します。
- **ファイルが移動した場合**は変更前のパスも確認し、インフラのファイルが別のディレクトリに移ってもTerraformの検証を実行します。
- **差分が取得できない場合**やGitHubの比較APIが返すファイル数が上限の300件に達した場合は、すべての検証を選びます。

この公開用リポジトリでは、GitHub APIの応答を模擬して判定処理そのものをテストします。判定結果によるジョブの省略は行いません。

## 手元で試す

Node.js 24とTerraform 1.17.1で確認しました。初期化時にAWSプロバイダーをダウンロードします。リポジトリのルートから実行してください。

```sh
node --test ci/scope.test.cjs
terraform fmt -check -recursive terraform
terraform -chdir=terraform init -backend=false -lockfile=readonly
terraform -chdir=terraform validate
terraform -chdir=terraform test
```

Node.jsで3件が合格し、Terraformで `Success! 2 passed, 0 failed.` と表示されます。テスト内の `command = apply` はモックに対して実行されるため、AWS認証情報は不要です。実際のAWSリソースは作成せず、配信先への疎通は検証対象に含めていません。
