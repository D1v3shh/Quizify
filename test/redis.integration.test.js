const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { test } = require("node:test");
const redis = require("../server/redisClient");
const stateStore = require("../server/gameStateStore");

const testUrl = process.env.UPSTASH_REDIS_TEST_REST_URL;
const testToken = process.env.UPSTASH_REDIS_TEST_REST_TOKEN;
const requestScope = crypto.randomBytes(16).toString("hex");
const requestId = () => crypto.randomUUID();

test(
  "Redis atomically joins concurrent players and prevents duplicate answers and scoring",
  { skip: !testUrl || !testToken },
  async () => {
    const previousUrl = process.env.UPSTASH_REDIS_REST_URL;
    const previousToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    process.env.UPSTASH_REDIS_REST_URL = testUrl;
    process.env.UPSTASH_REDIS_REST_TOKEN = testToken;

    const keys = [];
    try {
      const hostTokenHash = crypto.randomBytes(32).toString("hex");
      const hostId = crypto.randomUUID();
      const hostToken = crypto.randomBytes(32).toString("base64url");
      let pin;
      let game;
      let createRequestId;
      let created;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        pin = String(crypto.randomInt(100000, 1000000));
        game = {
          pin,
          title: "Redis integration quiz",
          questions: [{
            text: "Choose an answer",
            answers: ["A", "B"],
            correctIndex: 0,
            timeLimit: 20,
          }],
          state: "lobby",
          questionIndex: -1,
          questionStartedAt: null,
          players: {},
          playerOrder: [],
          answers: {},
          hostId,
          createdAt: Date.now(),
        };
        const hostSession = {
          role: "host",
          pin,
          principalId: hostId,
          name: "",
          tokenHash: hostTokenHash,
        };
        createRequestId = requestId();
        created = await stateStore.createGame({
          pin,
          game,
          session: hostSession,
          response: {
            ok: true,
            pin,
            title: game.title,
            total: game.questions.length,
            session: { role: "host", token: hostToken, principalId: hostId },
          },
          requestId: createRequestId,
          requestScope,
        });
        if (!created.collision) break;
      }
      assert.equal(created.ok, true);
      keys.push(
        `pin:${pin}`,
        stateStore.gameKey(pin),
        `session:${hostTokenHash}`,
        stateStore.requestKey("create", requestScope, createRequestId)
      );

      const players = Array.from({ length: 12 }, (_, index) => {
        const id = crypto.randomUUID();
        const tokenHash = crypto.randomBytes(32).toString("hex");
        const token = crypto.randomBytes(32).toString("base64url");
        const joinRequestId = requestId();
        keys.push(
          `session:${tokenHash}`,
          stateStore.requestKey("join", requestScope, joinRequestId)
        );
        return {
          id,
          tokenHash,
          token,
          name: `Player ${index + 1}`,
          joinRequestId,
        };
      });
      const joined = await Promise.all(players.map((player) =>
        stateStore.joinGame({
          pin,
          name: player.name,
          player: { id: player.id, name: player.name, score: 0, streak: 0 },
          session: {
            role: "player",
            pin,
            principalId: player.id,
            name: player.name,
            tokenHash: player.tokenHash,
          },
          response: {
            ok: true,
            pin,
            title: game.title,
            session: {
              role: "player",
              token: player.token,
              principalId: player.id,
              name: player.name,
            },
          },
          requestId: player.joinRequestId,
          requestScope,
        })
      ));
      assert.ok(joined.every((result) => result.ok));

      const activeGame = await stateStore.getGame(pin);
      assert.equal(activeGame.playerOrder.length, players.length);
      activeGame.state = "question";
      activeGame.questionIndex = 0;
      activeGame.questionStartedAt = Date.now() - 1000;
      activeGame.answers = {};
      await redis.command(
        "SET",
        stateStore.gameKey(pin),
        JSON.stringify(activeGame),
        "EX",
        stateStore.GAME_TTL_SECONDS
      );

      const answerRequestIds = players.map(() => [requestId(), requestId()]);
      for (let index = 0; index < players.length; index += 1) {
        for (const id of answerRequestIds[index]) {
          keys.push(stateStore.requestKey("answer", players[index].tokenHash, id));
        }
      }
      const answers = await Promise.all(players.flatMap((player, index) =>
        answerRequestIds[index].map((id, attempt) =>
          stateStore.submitAnswer({
            pin,
            playerId: player.id,
            answerIndex: attempt === 0 ? 0 : 1,
            answeredAt: Date.now(),
            tokenHash: player.tokenHash,
            requestId: id,
          })
        )
      ));
      assert.equal(answers.filter((answer) => answer.ok).length, players.length);
      assert.equal(
        (await stateStore.getGame(pin)).playerOrder.length,
        players.length
      );
      assert.equal(
        Object.keys((await stateStore.getGame(pin)).answers).length,
        players.length
      );

      const scoreRequestId = requestId();
      keys.push(stateStore.requestKey("score", hostTokenHash, scoreRequestId));
      const scored = await stateStore.scoreQuestion({
        pin,
        tokenHash: hostTokenHash,
        requestId: scoreRequestId,
      });
      assert.equal(scored.ok, true);
      const replayed = await stateStore.scoreQuestion({
        pin,
        tokenHash: hostTokenHash,
        requestId: scoreRequestId,
      });
      assert.equal(replayed.replayed, true);
      assert.deepEqual(replayed.results, scored.results);
    } finally {
      try {
        if (keys.length > 0) await redis.command("DEL", ...keys);
      } finally {
        if (previousUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
        else process.env.UPSTASH_REDIS_REST_URL = previousUrl;
        if (previousToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
        else process.env.UPSTASH_REDIS_REST_TOKEN = previousToken;
      }
    }
  }
);
