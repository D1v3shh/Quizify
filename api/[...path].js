require("../server/loadEnv");

const { handleApi } = require("../server/api");
const { configurationIssues } = require("../server/config");

module.exports = (request, response) => {
  const issues = configurationIssues();
  if (issues.length > 0) {
    response.statusCode = 503;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({
      error: `Server configuration is incomplete: ${issues.join(", ")}.`,
    }));
    return;
  }
  return handleApi(request, response);
};
