# 対戦の再開と手札の公開範囲をどうテストするか

対戦を途中で閉じても、残り時間や確定済みの結果は維持したい。さらにオンラインでは、同じ対戦を見ている人でも、本人・対戦相手・観戦者で見えてよい情報が異なる。

以下の3件は実際のテストから関数単位で抜粋した。ゲーム本体、共通の準備処理、ヘルパーはこのリポジトリに含まれない。各例は元のプロジェクトで実行した。

## 1. 時間切れの処理が二度走らないか

**Node.js / game/tests/match.test.ts**

乱数のシード、操作順、時刻を固定して、保存から復元した対戦と元の対戦を比較する。同じ結果でも、両方が同じように間違っている可能性がある。そこで期限の1ミリ秒前、期限ちょうど、同じ時刻での再実行について、期待値を個別に指定している。

| 時刻（ミリ秒） | 期待する動作 |
| ---: | --- |
| 100,000 | 30秒後を期限に設定 |
| 108,000 | カードを引いた後も期限を維持 |
| 129,999 | ターンを進めない |
| 130,000 | 戦闘に進む |
| 130,000（再実行） | 重複処理をしない |

```ts
test("the same seed, commands and external times replay through the CPU and timeout", () => {
  function replay(game: Match) {
    assert.ok(applyMatchAction(game, 0, { type: "opening", size: 5 }));
    const cpuAction = automaticAction(game, 1)!;
    assert.ok(applyMatchAction(game, 1, cpuAction));
    assert.ok(applyMatchAction(game, 1, automaticAction(game, 1)!, true));
    assert.ok(game.advance());
    const clock = syncMatchClock(game, 0, null, 100_000)!;
    assert.equal(clock.deadline, 130_000);
    assert.ok(applyMatchAction(game, 0, { type: "gems", amount: 4 }));
    assert.equal(syncMatchClock(game, 0, clock, 108_000), clock);
    assert.equal(expireMatchClock(game, 0, clock, 129_999), false);
    assert.ok(expireMatchClock(game, 0, clock, 130_000));
    assert.equal(expireMatchClock(game, 0, clock, 130_000), false);
    assert.equal(game.phase, "battle");
    assert.equal(syncMatchClock(game, 0, clock, 130_000), null);
    return JSON.parse(JSON.stringify(game));
  }
  const initial = new Match(1);
  assert.deepEqual(replay(Match.restore(JSON.parse(JSON.stringify(initial)))), replay(initial));
});
```

## 2. ブラウザで再読み込みすると時間が延びないか

**Playwright / game/tests/guest.spec.ts**

スマホ向けの画面でCPU対戦を開始し、再読み込み後に「つづきから」をタップする。保存データの時計が一致することに加え、時間切れで両者に5枚ずつ配られ、次の操作画面に進むことを確かめる。Playwrightの仮想時計で21秒進めるため、実時間で21秒待つ必要がない。

共通設定では対戦ルール、カード候補、演出速度を固定している。`saved(page)` はセッションストレージの保存内容を読み、`gems(page)` は魔石でカードを引くダイアログを探す。

```ts
test("rejoining the opening keeps its timer and deals five cards on timeout", async ({ page }) => {
  await page.clock.install();
  await page.goto("/?seed=0");
  await page.getByRole("button", { name: "CPU対戦 すぐ遊ぶ", exact: true }).tap();
  const startButton = page.getByRole("button", { name: "対戦開始", exact: true });
  await expect(startButton).toBeVisible();
  const startClock = (await saved(page)).clock;
  await page.reload();
  await page.getByRole("button", { name: "つづきから" }).tap();
  await expect(startButton).toBeVisible();
  expect((await saved(page)).clock).toEqual(startClock);
  await page.clock.fastForward(21_000);
  await expect(startButton).toHaveCount(0);
  await expect(gems(page)).toBeVisible();
  const started = await saved(page);
  expect(started.match.players.map((player: { openingSize: number }) => player.openingSize)).toEqual([5, 5]);
  expect(started.clock.key).toMatch(/^turn-/);
});
```

## 3. 交換したカードが観戦者のログに出ないか

**Node.js / game/tests/room.test.ts**

手番を持たない側からの交換操作を拒否し、本人の交換では魔石が24個から16個に減った状態を復元できることを確かめる。次の交換後に、同じ対戦から3種類の表示データを作る。

| 読み手 | 確かめること |
| --- | --- |
| 本人 | 交換した2枚のカードIDが手札に入っている |
| 相手・観戦者 | 手札の枚数と魔石残高は見える。手札の中身、交換候補、対象のカード名を含むイベントは見えない |

手札そのものを隠しても、イベント文からカードが分かる場合がある。最後の検証で、この2枚についてログからの漏れも調べる。

```ts
test("online exchange debits the active player once, keeps the card private, and uses the current turn clock", () => {
  const state = waitingRoom();
  joinRoom(state, 1, 0);
  assert.ok(settleRoom(state, 20_000));
  const match = state.match!;
  const seat = match.active;
  const opponent = seat === 0 ? 1 : 0;
  match.player.gems = 24;
  const handCount = match.player.hand.length;
  const action = { type: "exchangeUr", id: "snow" } as const;
  assert.ok(applyRoomAction(state, seat, { type: "gems", amount: 0 }, state.playback!.endsAt));
  const deadline = state.clock!.deadline;
  assert.equal(applyRoomAction(state, opponent, action, 22_000), false);
  assert.ok(applyRoomAction(state, seat, action, 22_000));
  const ready = state.playback!.endsAt;
  assert.equal(state.clock!.deadline - ready, deadline - 22_000);
  const restored = JSON.parse(JSON.stringify(state)) as RoomState;
  restored.match = Match.restore(restored.match!);
  assert.equal(restored.match.players[seat].gems, 16);
  assert.equal(viewMatchForSeat(restored.match, seat).exchange?.cost, 10);
  assert.ok(applyRoomAction(restored, seat, { type: "exchangeLr", id: "superPi" }, ready));
  assert.equal(applyRoomAction(restored, seat, action, restored.playback!.endsAt), false);
  assert.equal(restored.match.players[seat].gems, 0);
  assert.equal(viewMatchForSeat(restored.match, seat).exchange?.cost, 10);
  assert.deepEqual(viewMatchForSeat(restored.match, seat).hand.slice(-2).map(card => card.id), ["snow", "superPi"]);
  for (const publicView of [viewMatchForSeat(restored.match, opponent), viewMatchForSpectator(restored.match)]) {
    assert.equal(publicView.exchange, null);
    assert.equal(publicView.lrExchange, null);
    assert.equal(publicView.players[seat].gems, 0);
    assert.equal(publicView.players[seat].handCount, handCount + 2);
    assert.equal("hand" in publicView.players[seat], false);
    assert.ok(!publicView.events.some(event => /吹雪|超ピ/.test(event.text)));
  }
});
```

[開発事例のトップに戻る](../README.md)
