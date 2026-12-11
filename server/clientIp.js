function getClientIp(headers, remoteAddress) {
  const forwarded = headers["x-forwarded-for"];
  const forwardedValues = Array.isArray(forwarded)
    ? forwarded.flatMap((value) => value.split(","))
    : typeof forwarded === "string"
      ? forwarded.split(",")
      : [];
  const ip = forwardedValues.map((value) => value.trim()).filter(Boolean).at(-1);
  return ip || remoteAddress || "unknown";
}

module.exports = { getClientIp };
