(function exposeMicStatus(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.MicStatus = api;
})(typeof globalThis === "object" ? globalThis : this, function createMicStatus() {
  function permissionStateToMicState(permissionState) {
    if (permissionState === "granted") return "ready";
    if (permissionState === "denied") return "denied";
    if (permissionState === "prompt") return "prompt";
    return "unknown";
  }

  function classifyGetUserMediaFailure(error) {
    const name = error && error.name;
    return name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unknown";
  }

  return { classifyGetUserMediaFailure, permissionStateToMicState };
});
