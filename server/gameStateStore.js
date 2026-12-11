const { command, evaluate } = require("./redisClient");

const GAME_TTL_SECONDS = 2 * 60 * 60;

const CREATE_GAME = `
local cached = redis.call("GET", KEYS[4])
if cached then
  local response = cjson.decode(cached)
  response.replayed = true
  return cjson.encode(response)
end
if redis.call("EXISTS", KEYS[1]) == 1 then
  return cjson.encode({ ok = false, collision = true })
end
redis.call("SET", KEYS[1], "1", "EX", ARGV[4])
redis.call("SET", KEYS[2], ARGV[1], "EX", ARGV[4])
redis.call("SET", KEYS[3], ARGV[2], "EX", ARGV[4])
local response = cjson.decode(ARGV[3])
redis.call("SET", KEYS[4], cjson.encode(response), "EX", ARGV[4])
return cjson.encode(response)
`;

const JOIN_GAME = `
local cached = redis.call("GET", KEYS[3])
if cached then
  local response = cjson.decode(cached)
  response.replayed = true
  return cjson.encode(response)
end
local raw = redis.call("GET", KEYS[1])
if not raw then return cjson.encode({ ok = false, error = "Game not found. Check the PIN." }) end
local game = cjson.decode(raw)
if game.state ~= "lobby" then return cjson.encode({ ok = false, error = "This game has already started." }) end
local name = ARGV[1]
local lowered = string.lower(name)
for _, id in ipairs(game.playerOrder) do
  if string.lower(game.players[id].name) == lowered then
    return cjson.encode({ ok = false, error = "That name is taken." })
  end
end
local player = cjson.decode(ARGV[2])
game.players[player.id] = player
table.insert(game.playerOrder, player.id)
redis.call("SET", KEYS[1], cjson.encode(game), "EX", ARGV[5])
redis.call("SET", KEYS[2], ARGV[3], "EX", ARGV[5])
local response = cjson.decode(ARGV[4])
redis.call("SET", KEYS[3], cjson.encode(response), "EX", ARGV[5])
return cjson.encode(response)
`;

const SUBMIT_ANSWER = `
local cached = redis.call("GET", KEYS[2])
if cached then
  local response = cjson.decode(cached)
  response.replayed = true
  return cjson.encode(response)
end
local raw = redis.call("GET", KEYS[1])
if not raw then return cjson.encode({ ok = false, error = "Game not found." }) end
local game = cjson.decode(raw)
if game.state ~= "question" then return cjson.encode({ ok = false, error = "The question is not accepting answers." }) end
if not game.players[ARGV[1]] then return cjson.encode({ ok = false, error = "Player session is not in this game." }) end
if game.answers[ARGV[1]] then return cjson.encode({ ok = false, error = "An answer has already been submitted." }) end
local index = tonumber(ARGV[2])
local q = game.questions[game.questionIndex + 1]
if not index or index < 0 or index >= #q.answers then return cjson.encode({ ok = false, error = "Answer index is invalid." }) end
if tonumber(ARGV[3]) > game.questionStartedAt + q.timeLimit * 1000 then
  return cjson.encode({ ok = false, error = "The answer time has expired." })
end
game.answers[ARGV[1]] = { answerIndex = index, answeredAt = tonumber(ARGV[3]) }
redis.call("SET", KEYS[1], cjson.encode(game), "EX", ARGV[5])
local answered = 0
for _ in pairs(game.answers) do answered = answered + 1 end
local response = { ok = true, answered = answered, total = #game.playerOrder, allIn = answered >= #game.playerOrder }
redis.call("SET", KEYS[2], cjson.encode(response), "EX", ARGV[5])
return cjson.encode(response)
`;

const ADVANCE_QUESTION = `
local cached = redis.call("GET", KEYS[2])
if cached then
  local response = cjson.decode(cached)
  response.replayed = true
  return cjson.encode(response)
end
local raw = redis.call("GET", KEYS[1])
if not raw then return cjson.encode({ ok = false, error = "Game not found." }) end
local game = cjson.decode(raw)
if game.state == "question" then
  return cjson.encode({ ok = false, error = "Wait until the current question is revealed before advancing." })
end
if game.state == "ended" then
  local response = {
    ok = true,
    ended = true,
    leaderboard = game.finalLeaderboard,
    resultId = game.resultId,
    playedAt = game.endedAt
  }
  redis.call("SET", KEYS[2], cjson.encode(response), "EX", ARGV[3])
  return cjson.encode(response)
end
game.questionIndex = game.questionIndex + 1
if game.questionIndex >= #game.questions then
  game.state = "ended"
  game.finalLeaderboard = cjson.decode(ARGV[2])
  game.resultId = game.resultId or ARGV[4]
  game.endedAt = game.endedAt or ARGV[5]
  redis.call("SET", KEYS[1], cjson.encode(game), "EX", ARGV[3])
  local response = {
    ok = true,
    ended = true,
    leaderboard = game.finalLeaderboard,
    resultId = game.resultId,
    playedAt = game.endedAt
  }
  redis.call("SET", KEYS[2], cjson.encode(response), "EX", ARGV[3])
  return cjson.encode(response)
end
game.state = "question"
game.questionStartedAt = tonumber(ARGV[1])
game.answers = {}
game.lastResults = nil
local q = game.questions[game.questionIndex + 1]
redis.call("SET", KEYS[1], cjson.encode(game), "EX", ARGV[3])
local response = {
  ok = true,
  ended = false,
  question = {
    index = game.questionIndex,
    total = #game.questions,
    text = q.text,
    answers = q.answers,
    timeLimit = q.timeLimit
  }
}
redis.call("SET", KEYS[2], cjson.encode(response), "EX", ARGV[3])
return cjson.encode(response)
`;

const SCORE_QUESTION = `
local cached = redis.call("GET", KEYS[2])
if cached then
  local response = cjson.decode(cached)
  response.replayed = true
  return cjson.encode(response)
end
local raw = redis.call("GET", KEYS[1])
if not raw then return cjson.encode({ ok = false, error = "Game not found." }) end
local game = cjson.decode(raw)
if game.state ~= "question" then return cjson.encode({ ok = false, error = "No active question." }) end
local question = game.questions[game.questionIndex + 1]
local distribution = {}
for i = 1, #question.answers do distribution[i] = 0 end
local playerResults = {}
local timeLimitMs = question.timeLimit * 1000
for _, playerId in ipairs(game.playerOrder) do
  local player = game.players[playerId]
  local answer = game.answers[playerId]
  local correct = answer ~= nil and answer.answerIndex == question.correctIndex
  if correct then
    local elapsed = answer.answeredAt - game.questionStartedAt
    local fraction = math.max(0, 1 - elapsed / timeLimitMs)
    player.score = player.score + math.floor(1000 * (0.5 + 0.5 * fraction) + 0.5)
    player.streak = player.streak + 1
    distribution[answer.answerIndex + 1] = distribution[answer.answerIndex + 1] + 1
  else
    player.streak = 0
  end
  if answer and not correct then distribution[answer.answerIndex + 1] = distribution[answer.answerIndex + 1] + 1 end
  playerResults[playerId] = {
    correct = correct,
    answered = answer ~= nil,
    score = player.score,
    streak = player.streak
  }
end
local leaderboard = {}
for _, playerId in ipairs(game.playerOrder) do
  local player = game.players[playerId]
  table.insert(leaderboard, { id = playerId, name = player.name, score = player.score })
end
table.sort(leaderboard, function(a, b)
  if a.score == b.score then return a.name < b.name end
  return a.score > b.score
end)
while #leaderboard > 5 do table.remove(leaderboard) end
game.state = "reveal"
game.lastResults = {
  correctIndex = question.correctIndex,
  distribution = distribution,
  leaderboard = leaderboard,
  playerResults = playerResults
}
redis.call("SET", KEYS[1], cjson.encode(game), "EX", ARGV[2])
local response = { ok = true, results = game.lastResults }
redis.call("SET", KEYS[2], cjson.encode(response), "EX", ARGV[2])
return cjson.encode(response)
`;

const MARK_RESULTS_SAVED = `
local raw = redis.call("GET", KEYS[1])
if not raw then return 0 end
local game = cjson.decode(raw)
game.resultsSaved = true
redis.call("SET", KEYS[1], cjson.encode(game), "EX", ARGV[1])
return 1
`;

function gameKey(pin) {
  return `game:${pin}`;
}

function requestKey(namespace, tokenHash, requestId) {
  return `request:${namespace}:${tokenHash}:${requestId}`;
}

async function getGame(pin) {
  const raw = await command("GET", gameKey(pin));
  return raw ? JSON.parse(raw) : null;
}

async function createGame({ pin, game, session, response, requestId, requestScope }) {
  const tokenHash = session.tokenHash;
  return evaluate(
    CREATE_GAME,
    [
      `pin:${pin}`,
      gameKey(pin),
      `session:${tokenHash}`,
      requestKey("create", requestScope, requestId),
    ],
    [JSON.stringify(game), JSON.stringify(session), JSON.stringify(response), GAME_TTL_SECONDS]
  ).then(JSON.parse);
}

async function joinGame({ pin, name, player, session, response, requestId, requestScope }) {
  return evaluate(
    JOIN_GAME,
    [
      gameKey(pin),
      `session:${session.tokenHash}`,
      requestKey("join", requestScope, requestId),
    ],
    [name, JSON.stringify(player), JSON.stringify(session), JSON.stringify(response), GAME_TTL_SECONDS]
  ).then(JSON.parse);
}

async function submitAnswer({ pin, playerId, answerIndex, answeredAt, tokenHash, requestId }) {
  return evaluate(
    SUBMIT_ANSWER,
    [gameKey(pin), requestKey("answer", tokenHash, requestId)],
    [playerId, answerIndex, answeredAt, "", GAME_TTL_SECONDS]
  ).then(JSON.parse);
}

async function advanceQuestion({ pin, startedAt, finalLeaderboard, resultId, endedAt, tokenHash, requestId }) {
  return evaluate(
    ADVANCE_QUESTION,
    [gameKey(pin), requestKey("next", tokenHash, requestId)],
    [startedAt, JSON.stringify(finalLeaderboard), GAME_TTL_SECONDS, resultId, endedAt]
  ).then(JSON.parse);
}

async function scoreQuestion({ pin, tokenHash, requestId }) {
  return evaluate(
    SCORE_QUESTION,
    [gameKey(pin), requestKey("score", tokenHash, requestId)],
    [tokenHash, GAME_TTL_SECONDS]
  ).then(JSON.parse);
}

async function markResultsSaved(pin) {
  return evaluate(MARK_RESULTS_SAVED, [gameKey(pin)], [GAME_TTL_SECONDS]);
}

module.exports = {
  GAME_TTL_SECONDS,
  createGame,
  gameKey,
  getGame,
  joinGame,
  markResultsSaved,
  requestKey,
  scoreQuestion,
  submitAnswer,
  advanceQuestion,
};
