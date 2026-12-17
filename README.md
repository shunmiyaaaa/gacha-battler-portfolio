# ガチャバトラー｜Terraformと自動テスト設計

[ブラウザで遊ぶ（CPU対戦は登録不要）](https://gacha-battler.com/)

ガチャバトラーはスマホで遊べる1対1のカードゲームです。開発時に取り組んだ課題のうち、静的ファイルの配信と対戦の公平性に関する設計を紹介します。

| 課題 | 設計と検証方法 |
| --- | --- |
| 配信用のファイルだけをS3から読み出したい | [Terraform構成](terraform/main.tf) と [AWSをモックしたテスト2件](terraform/tests/static.tftest.hcl) |
| 再読み込みで持ち時間が延びたり、時間切れの処理が重複したりしないか | [Node.jsの境界値テストとPlaywrightの再開テスト](tests/README.md) |
| 観戦者に対戦中の手札が漏れないか | [本人・対戦相手・観戦者の表示データを比較するテスト](tests/README.md#3-交換したカードが観戦者のログに出ないか) |

対戦テスト3件はゲーム本体に依存するため、実際のテストコードと設計意図を閲覧用に掲載しています。Terraformのテストはこのリポジトリだけで実行できます。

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

## 手元で試す

Terraform 1.17.1で確認しました。初期化時にAWSプロバイダーをダウンロードします。リポジトリのルートから実行してください。

```sh
terraform fmt -check -recursive terraform
terraform -chdir=terraform init -backend=false -lockfile=readonly
terraform -chdir=terraform validate
terraform -chdir=terraform test
```

成功時は `Success! 2 passed, 0 failed.` と表示されます。テスト内の `command = apply` はモックに対して実行されるため、AWS認証情報は不要です。実際のAWSリソースは作成せず、配信先への疎通は検証対象に含めていません。
