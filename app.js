(() => {
  "use strict";

  const RETELL_PUBLIC_KEY = "public_key_8d200df4744e14986096e";
  const RETRY_DELAY_MS = 5_000;
  const MAX_MONITOR_WAIT_MS = 15 * 60 * 1_000;

  const params = new URLSearchParams(window.location.search);
  const callId = (params.get("call_id") || "").trim();
  const isMockMode = params.get("mock") === "1";
  const ClientConstructor = isMockMode ? window.MockRetellClient : window.RetellClient;
  const MicStatus = window.MicStatus || {
    classifyGetUserMediaFailure: () => "unknown",
    permissionStateToMicState: () => "unknown",
  };

  const elements = {
    callId: document.getElementById("callId"),
    cancelEndButton: document.getElementById("cancelEndButton"),
    cancelTakeOverButton: document.getElementById("cancelTakeOverButton"),
    confirmEndButton: document.getElementById("confirmEndButton"),
    confirmTakeOverButton: document.getElementById("confirmTakeOverButton"),
    elapsedTime: document.getElementById("elapsedTime"),
    endCallButton: document.getElementById("endCallButton"),
    endConfirm: document.getElementById("endConfirm"),
    errorArea: document.getElementById("errorArea"),
    listenButton: document.getElementById("listenButton"),
    micReadiness: document.getElementById("micReadiness"),
    micReadyButton: document.getElementById("micReadyButton"),
    micStatusText: document.getElementById("micStatusText"),
    modeNote: document.getElementById("modeNote"),
    muteButton: document.getElementById("muteButton"),
    page: document.querySelector(".shell"),
    statusBanner: document.getElementById("statusBanner"),
    statusText: document.getElementById("statusText"),
    statusTitle: document.getElementById("statusTitle"),
    takeOverButton: document.getElementById("takeOverButton"),
    takeOverConfirm: document.getElementById("takeOverConfirm"),
    takeOverConfirmText: document.getElementById("takeOverConfirmText"),
    transcript: document.getElementById("transcript"),
  };

  const state = {
    busy: "",
    connectedAt: null,
    ended: false,
    endedAt: null,
    error: "",
    generation: 0,
    monitorStartedAt: null,
    micPermissionChangeHandler: null,
    micPermissionStatus: null,
    micState: "unknown",
    muted: false,
    note: isMockMode ? "Test mode is active. No Retell connection is made." : "",
    retryTimer: null,
    retrying: false,
    status: "starting",
    userScrolledUp: false,
    wakeLock: null,
    wakeLockRequest: null,
    wakeLockRequestId: 0,
    watch: null,
  };

  let elapsedTimerId = null;

  const statusCopy = {
    connecting: {
      title: "Waiting for the call",
      text: "Not connected yet. Listen and Take over become available when the call is live.",
    },
    monitoring: {
      title: "Monitoring the call",
      text: "Live transcript is connected. Tap Listen to hear silently.",
    },
    listening: {
      title: "Listening silently",
      text: "You can hear the call. Your microphone is not being sent.",
    },
    taken_over: {
      title: "You are on the call",
      text: "The AI has stopped. The transcript is paused. Keep this page open or the call will end.",
    },
    retrying: {
      title: "Waiting for the live call",
      text: "The call is not live yet. The monitor will try again shortly.",
    },
    ended: {
      title: "Call ended",
      text: "This call is over. Controls are unavailable.",
    },
    failed: {
      title: "Could not start the monitor",
      text: "Read the message below, then check the call ID and page setup.",
    },
    setup: {
      title: "Setup needed",
      text: "Add the allowed Retell public key before using this page.",
    },
    missing_call_id: {
      title: "Missing call ID",
      text: "Open this page with a call ID in the page address.",
    },
    starting: {
      title: "Preparing monitor",
      text: "Checking this call.",
    },
  };

  function setError(message) {
    state.error = message;
    elements.errorArea.textContent = message;
    elements.errorArea.hidden = !message;
  }

  function clearError() {
    setError("");
  }

  function setNote(note) {
    state.note = note;
    elements.modeNote.textContent = note;
    elements.modeNote.hidden = !note;
  }

  function statusDetails() {
    if (state.busy === "listening") {
      return { title: "Starting silent audio", text: "Connecting you to the call audio." };
    }
    if (state.busy === "taking_over") {
      return { title: "Taking over the call", text: "Your browser may ask for microphone permission." };
    }
    if (state.busy === "ending") {
      return { title: "Ending the call", text: "Hanging up for everyone." };
    }
    return statusCopy[state.status] || statusCopy.starting;
  }

  function isMonitorReady() {
    return state.status === "monitoring" || state.status === "listening";
  }

  function microphoneDetails() {
    if (state.micState === "checking") {
      return { button: "Checking microphone", disabled: true, text: "Checking microphone readiness." };
    }
    if (state.micState === "ready") {
      return { button: "Microphone ready", disabled: true, text: "Microphone ready. Take over is instant." };
    }
    if (state.micState === "denied") {
      return {
        button: "Microphone blocked",
        disabled: true,
        text: "Microphone is blocked for this site. Allow it in the browser's site settings before taking over.",
      };
    }
    return {
      button: "Set up microphone",
      disabled: false,
      text: "One-time check so Take over has no browser prompt.",
    };
  }

  function hasUsableWatch() {
    return Boolean(state.watch)
      && !state.retrying
      && !state.ended
      && (state.status === "monitoring" || state.status === "listening" || state.status === "taken_over");
  }

  function render() {
    const details = statusDetails();
    const actionBusy = Boolean(state.busy);
    const canListen = isMonitorReady() && !actionBusy;
    const canTakeOver = isMonitorReady() && !actionBusy;
    const canEnd = hasUsableWatch() && !actionBusy && state.status !== "ended";
    const hasTakenOver = state.status === "taken_over";
    const canSetUpMic = isMonitorReady();
    const micDetails = microphoneDetails();

    elements.statusBanner.dataset.state = state.status;
    elements.statusTitle.textContent = details.title;
    elements.statusText.textContent = details.text;

    elements.micReadiness.hidden = !canSetUpMic;
    elements.micReadyButton.textContent = micDetails.button;
    elements.micReadyButton.disabled = micDetails.disabled || actionBusy || !canSetUpMic;
    elements.micStatusText.textContent = micDetails.text;

    elements.takeOverConfirmText.textContent = state.micState === "ready"
      ? "The AI stops permanently and will not resume. You will speak directly to the other person."
      : "The AI stops permanently and will not resume. You will speak directly to the other person. The browser may ask for microphone permission first.";

    elements.listenButton.textContent = state.status === "listening" ? "Stop listening" : "Listen";
    elements.listenButton.hidden = hasTakenOver || state.status === "ended";
    elements.listenButton.disabled = !canListen;
    elements.listenButton.title = canListen ? "" : "Available after the live monitor connects.";

    elements.takeOverButton.hidden = hasTakenOver || state.status === "ended";
    elements.takeOverButton.disabled = !canTakeOver;
    elements.takeOverButton.title = canTakeOver ? "" : "Available after the live monitor connects.";

    elements.muteButton.hidden = !hasTakenOver;
    elements.muteButton.disabled = !hasTakenOver || actionBusy;
    elements.muteButton.textContent = state.muted ? "Unmute" : "Mute";

    elements.endCallButton.disabled = !canEnd;
    elements.endCallButton.title = canEnd ? "" : "Available while the monitor has a live session.";
  }

  function setStatus(nextStatus) {
    state.status = nextStatus;
    render();
  }

  function formatElapsed(totalSeconds) {
    const hours = Math.floor(totalSeconds / 3_600);
    const minutes = Math.floor((totalSeconds % 3_600) / 60);
    const seconds = totalSeconds % 60;
    const twoDigits = (value) => String(value).padStart(2, "0");
    return hours > 0 ? `${twoDigits(hours)}:${twoDigits(minutes)}:${twoDigits(seconds)}` : `${twoDigits(minutes)}:${twoDigits(seconds)}`;
  }

  function updateElapsedTime() {
    if (!state.connectedAt) {
      elements.elapsedTime.textContent = "--:--";
      return;
    }
    const endPoint = state.endedAt || Date.now();
    const seconds = Math.max(0, Math.floor((endPoint - state.connectedAt) / 1_000));
    elements.elapsedTime.textContent = formatElapsed(seconds);
  }

  function startElapsedTimer() {
    if (!state.connectedAt) state.connectedAt = Date.now();
    updateElapsedTime();
    if (elapsedTimerId === null) {
      elapsedTimerId = window.setInterval(updateElapsedTime, 1_000);
    }
  }

  function stopElapsedTimer() {
    updateElapsedTime();
    if (elapsedTimerId !== null) {
      window.clearInterval(elapsedTimerId);
      elapsedTimerId = null;
    }
  }

  function isNearTranscriptBottom() {
    const remaining = elements.transcript.scrollHeight - elements.transcript.scrollTop - elements.transcript.clientHeight;
    return remaining < 36;
  }

  function utterancePresentation(utterance) {
    if (utterance.role === "agent") {
      return { className: "agent", label: "AI agent", text: utterance.content || "…" };
    }
    if (utterance.role === "user" || utterance.role === "transfer_target") {
      return { className: "other", label: "Other party", text: utterance.content || "…" };
    }
    if (utterance.role === "dtmf") {
      return { className: "activity", label: "Keypad", text: `Pressed ${utterance.digit || "a key"}` };
    }
    if (utterance.role === "node_transition") {
      return { className: "activity", label: "Call activity", text: `Moved to ${utterance.new_node_name || "a new step"}` };
    }
    if (utterance.role === "tool_call_invocation") {
      return { className: "activity", label: "Call activity", text: `Using ${utterance.name || "a tool"}` };
    }
    return { className: "activity", label: "Call activity", text: utterance.content || utterance.arguments || "Call update" };
  }

  function renderTranscript(transcript) {
    const shouldStayAtBottom = !state.userScrolledUp || isNearTranscriptBottom();
    elements.transcript.replaceChildren();

    if (!Array.isArray(transcript) || transcript.length === 0) {
      const empty = document.createElement("p");
      empty.className = "transcript-empty";
      empty.textContent = "Transcript will appear here when the call is live.";
      elements.transcript.append(empty);
      return;
    }

    for (const utterance of transcript) {
      const display = utterancePresentation(utterance || {});
      const line = document.createElement("article");
      line.className = `utterance ${display.className}`;
      const label = document.createElement("span");
      label.className = "utterance-label";
      label.textContent = display.label;
      const text = document.createElement("span");
      text.textContent = display.text;
      line.append(label, text);
      elements.transcript.append(line);
    }

    if (shouldStayAtBottom) {
      elements.transcript.scrollTop = elements.transcript.scrollHeight;
      state.userScrolledUp = false;
    }
  }

  function errorMessage(error) {
    if (error instanceof Error && error.message) return error.message;
    return String(error || "Unknown error");
  }

  function clearMicrophonePermissionListener() {
    const permissionStatus = state.micPermissionStatus;
    const handler = state.micPermissionChangeHandler;
    if (permissionStatus && handler) {
      if (typeof permissionStatus.removeEventListener === "function") {
        permissionStatus.removeEventListener("change", handler);
      } else if (permissionStatus.onchange === handler) {
        permissionStatus.onchange = null;
      }
    }
    state.micPermissionStatus = null;
    state.micPermissionChangeHandler = null;
  }

  async function checkMicrophonePermission() {
    clearMicrophonePermissionListener();
    if (!window.isSecureContext || !navigator.permissions || typeof navigator.permissions.query !== "function") {
      state.micState = "unknown";
      render();
      return;
    }

    state.micState = "checking";
    render();
    try {
      const permissionStatus = await navigator.permissions.query({ name: "microphone" });
      const updatePermissionState = () => {
        state.micState = MicStatus.permissionStateToMicState(permissionStatus.state);
        render();
      };
      state.micPermissionStatus = permissionStatus;
      state.micPermissionChangeHandler = updatePermissionState;
      if (typeof permissionStatus.addEventListener === "function") {
        permissionStatus.addEventListener("change", updatePermissionState);
      } else {
        permissionStatus.onchange = updatePermissionState;
      }
      updatePermissionState();
    } catch {
      state.micState = "unknown";
      render();
    }
  }

  async function prepareMicrophone() {
    if (!isMonitorReady() || state.busy || state.micState === "ready" || state.micState === "denied") return;

    const mediaDevices = navigator.mediaDevices;
    if (!window.isSecureContext || !mediaDevices || typeof mediaDevices.getUserMedia !== "function") {
      state.micState = "unknown";
      setError("Microphone setup is not available in this browser.");
      render();
      return;
    }

    state.micState = "checking";
    render();
    try {
      const stream = await mediaDevices.getUserMedia({ audio: true });
      for (const track of stream.getTracks()) track.stop();
      state.micState = "ready";
      clearError();
    } catch (error) {
      state.micState = MicStatus.classifyGetUserMediaFailure(error);
      setError(`Could not set up microphone: ${errorMessage(error)}`);
    } finally {
      render();
    }
  }

  function isRetryableMonitorError(message) {
    return /call not live|lost connection to the call monitor/i.test(message);
  }

  function isRetryableStartError(message) {
    return isRetryableMonitorError(message) || /network|websocket|failed to fetch/i.test(message);
  }

  function clearRetryTimer() {
    if (state.retryTimer !== null) {
      window.clearTimeout(state.retryTimer);
      state.retryTimer = null;
    }
  }

  function shouldHoldWakeLock() {
    return !state.ended
      && document.visibilityState === "visible"
      && (state.status === "listening" || state.status === "taken_over");
  }

  async function releaseWakeLock() {
    state.wakeLockRequestId += 1;
    state.wakeLockRequest = null;
    const sentinel = state.wakeLock;
    state.wakeLock = null;
    if (!sentinel) return;
    try {
      await sentinel.release();
    } catch {
      // A released wake lock can reject when the document is already closing.
    }
  }

  async function requestWakeLock() {
    const wakeLockAvailable = "wakeLock" in navigator;
    if (!shouldHoldWakeLock() || state.wakeLock || state.wakeLockRequest || !wakeLockAvailable) {
      if (!wakeLockAvailable && !isMockMode) {
        setNote("Screen stay-awake is not available here. Keep this page open while listening.");
      }
      return;
    }

    const requestId = state.wakeLockRequestId + 1;
    state.wakeLockRequestId = requestId;
    let request = null;
    try {
      request = navigator.wakeLock.request("screen");
      state.wakeLockRequest = request;
      const sentinel = await request;
      if (state.wakeLockRequest !== request || state.wakeLockRequestId !== requestId || !shouldHoldWakeLock()) {
        try {
          await sentinel.release();
        } catch {
          // Ignore a late sentinel that the browser already released.
        }
        return;
      }
      state.wakeLock = sentinel;
      sentinel.addEventListener("release", () => {
        if (state.wakeLock === sentinel) state.wakeLock = null;
      });
    } catch {
      if (!isMockMode && state.wakeLockRequestId === requestId && shouldHoldWakeLock()) {
        setNote("Screen stay-awake could not start. Keep this page open while listening.");
      }
    } finally {
      if (request && state.wakeLockRequest === request) state.wakeLockRequest = null;
    }
  }

  function isolateDialog(activeDialog) {
    for (const child of elements.page.children) {
      child.inert = Boolean(activeDialog && child !== activeDialog);
    }
  }

  function closeConfirmations() {
    elements.takeOverConfirm.hidden = true;
    elements.endConfirm.hidden = true;
    elements.takeOverButton.setAttribute("aria-expanded", "false");
    elements.endCallButton.setAttribute("aria-expanded", "false");
    isolateDialog(null);
  }

  function finishEnded() {
    if (state.ended) return;
    state.ended = true;
    state.endedAt = Date.now();
    state.retrying = false;
    state.busy = "";
    clearRetryTimer();
    closeConfirmations();
    setStatus("ended");
    stopElapsedTimer();
    void releaseWakeLock();
  }

  function failSetup(message, status = "failed") {
    state.retrying = false;
    state.busy = "";
    clearRetryTimer();
    state.watch = null;
    setError(message);
    setStatus(status);
  }

  function scheduleRetry(message) {
    const elapsed = Date.now() - state.monitorStartedAt;
    const remaining = MAX_MONITOR_WAIT_MS - elapsed;
    if (remaining <= 0) {
      failSetup("The call did not become live within 15 minutes. Check the call ID or start a new monitor page.");
      return;
    }

    state.retrying = true;
    state.watch = null;
    state.busy = "";
    setError(`Retell has not connected to this live call yet: ${message}\nRetrying automatically.`);
    setStatus("retrying");
    void releaseWakeLock();

    const delay = Math.min(RETRY_DELAY_MS, remaining);
    state.retryTimer = window.setTimeout(() => {
      state.retryTimer = null;
      state.retrying = false;
      startMonitorAttempt();
    }, delay);
  }

  function handleMonitorStatus(generation, status) {
    if (generation !== state.generation || state.ended || state.retrying || state.status === "failed") return;

    if (status === "ended") {
      finishEnded();
      return;
    }

    const previousStatus = state.status;
    state.status = status;
    if (status === "monitoring" && previousStatus === "connecting") {
      state.monitorStartedAt = Date.now();
    }
    if (status === "monitoring" || status === "listening" || status === "taken_over") {
      startElapsedTimer();
      clearError();
    }
    if (status === "listening" || status === "taken_over") void requestWakeLock();
    if (status === "monitoring") {
      state.muted = false;
      void releaseWakeLock();
      if (isMockMode) setNote("Test mode is active. No Retell connection is made.");
    }
    render();
  }

  function handleTranscript(generation, transcript) {
    if (generation !== state.generation || state.ended || state.retrying || state.status === "failed") return;
    renderTranscript(transcript);
  }

  function handleMonitorError(generation, error) {
    if (generation !== state.generation || state.ended || state.retrying || state.status === "failed") return;
    const message = errorMessage(error);
    const sessionStatus = state.watch && state.watch.status ? state.watch.status : state.status;

    if (sessionStatus === "connecting") {
      if (isRetryableStartError(message)) {
        scheduleRetry(message);
      } else {
        failSetup(`Could not start the monitor: ${message}`);
      }
      return;
    }

    if (sessionStatus !== "taken_over" && isRetryableMonitorError(message)) {
      scheduleRetry(message);
      return;
    }

    setError(`Monitor problem: ${message}`);
    render();
  }

  function handleMonitorEnd(generation) {
    if (generation !== state.generation || state.ended || state.retrying || state.status === "failed") return;
    finishEnded();
  }

  function startMonitorAttempt() {
    if (state.ended || state.status === "failed") return;
    const generation = state.generation + 1;
    state.generation = generation;
    state.status = "connecting";
    state.watch = null;
    state.muted = false;
    render();

    try {
      const client = new ClientConstructor({ key: RETELL_PUBLIC_KEY });
      const watch = client.monitorCall({
        call_id: callId,
        transcript: true,
        hooks: {
          onEnd: () => handleMonitorEnd(generation),
          onError: (error) => handleMonitorError(generation, error),
          onStatus: (status) => handleMonitorStatus(generation, status),
          onTranscript: (transcript) => handleTranscript(generation, transcript),
        },
      });
      state.watch = watch;
      if (watch.status && watch.status !== state.status) handleMonitorStatus(generation, watch.status);
      render();
    } catch (error) {
      const message = errorMessage(error);
      if (isRetryableStartError(message)) scheduleRetry(message);
      else failSetup(`Could not start the monitor: ${message}`);
    }
  }

  function startMonitoring() {
    state.monitorStartedAt = Date.now();
    startMonitorAttempt();
  }

  async function toggleListening() {
    if (!isMonitorReady() || !state.watch || state.busy) return;
    clearError();

    if (state.status === "listening") {
      try {
        state.watch.stopListening();
        await releaseWakeLock();
        if (state.watch.status === "monitoring") handleMonitorStatus(state.generation, "monitoring");
      } catch (error) {
        setError(`Could not stop listening: ${errorMessage(error)}`);
        render();
      }
      return;
    }

    state.busy = "listening";
    render();
    try {
      const listening = state.watch.listen();
      await listening;
      if (state.watch.status === "listening") handleMonitorStatus(state.generation, "listening");
    } catch (error) {
      setError(`Could not start listening: ${errorMessage(error)}`);
    } finally {
      state.busy = "";
      render();
    }
  }

  function openTakeOverConfirmation() {
    if (!isMonitorReady() || state.busy) return;
    elements.endConfirm.hidden = true;
    elements.takeOverConfirm.hidden = false;
    elements.takeOverButton.setAttribute("aria-expanded", "true");
    isolateDialog(elements.takeOverConfirm);
    elements.confirmTakeOverButton.focus();
  }

  async function takeOverCall() {
    if (!isMonitorReady() || !state.watch || state.busy) return;
    clearError();
    closeConfirmations();
    state.busy = "taking_over";
    render();
    try {
      const takingOver = state.watch.takeOver();
      await takingOver;
      if (state.watch.status === "taken_over") handleMonitorStatus(state.generation, "taken_over");
    } catch (error) {
      setError(`Could not take over: ${errorMessage(error)}`);
    } finally {
      state.busy = "";
      render();
    }
  }

  function toggleMute() {
    if (state.status !== "taken_over" || !state.watch || state.busy) return;
    try {
      if (state.muted) {
        state.watch.unmute();
        state.muted = false;
      } else {
        state.watch.mute();
        state.muted = true;
      }
      render();
    } catch (error) {
      setError(`Could not change microphone mute: ${errorMessage(error)}`);
      render();
    }
  }

  function openEndConfirmation() {
    if (!hasUsableWatch() || state.busy) return;
    elements.takeOverConfirm.hidden = true;
    elements.takeOverButton.setAttribute("aria-expanded", "false");
    elements.endConfirm.hidden = false;
    elements.endCallButton.setAttribute("aria-expanded", "true");
    isolateDialog(elements.endConfirm);
    elements.confirmEndButton.focus();
  }

  async function endCall() {
    if (!hasUsableWatch() || state.busy) return;
    clearError();
    closeConfirmations();
    state.busy = "ending";
    render();
    try {
      const ending = state.watch.end();
      await ending;
      if (state.watch.status === "ended") finishEnded();
    } catch (error) {
      setError(`Could not end the call: ${errorMessage(error)}`);
    } finally {
      state.busy = "";
      render();
    }
  }

  elements.listenButton.addEventListener("click", () => { void toggleListening(); });
  elements.micReadyButton.addEventListener("click", () => { void prepareMicrophone(); });
  elements.takeOverButton.addEventListener("click", openTakeOverConfirmation);
  elements.cancelTakeOverButton.addEventListener("click", () => {
    closeConfirmations();
    elements.takeOverButton.focus();
  });
  elements.confirmTakeOverButton.addEventListener("click", () => { void takeOverCall(); });
  elements.muteButton.addEventListener("click", toggleMute);
  elements.endCallButton.addEventListener("click", openEndConfirmation);
  elements.cancelEndButton.addEventListener("click", () => {
    closeConfirmations();
    elements.endCallButton.focus();
  });
  elements.confirmEndButton.addEventListener("click", () => { void endCall(); });
  elements.transcript.addEventListener("scroll", () => {
    state.userScrolledUp = !isNearTranscriptBottom();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const takeOverWasOpen = !elements.takeOverConfirm.hidden;
    const endWasOpen = !elements.endConfirm.hidden;
    closeConfirmations();
    if (takeOverWasOpen && !elements.takeOverButton.disabled) elements.takeOverButton.focus();
    if (endWasOpen && !elements.endCallButton.disabled) elements.endCallButton.focus();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && (state.status === "listening" || state.status === "taken_over")) {
      void requestWakeLock();
    } else if (document.visibilityState !== "visible") {
      void releaseWakeLock();
    }
  });
  window.addEventListener("pagehide", () => {
    clearRetryTimer();
    clearMicrophonePermissionListener();
    void releaseWakeLock();
  });

  elements.callId.textContent = callId || "Not provided";
  setNote(state.note);
  updateElapsedTime();
  render();
  void checkMicrophonePermission();

  if (!callId) {
    failSetup("Open this page with ?call_id= followed by the Retell call ID.", "missing_call_id");
  } else if (!isMockMode && RETELL_PUBLIC_KEY.endsWith("_REPLACE_ME")) {
    failSetup("Replace the public-key placeholder in app.js with the allowed-domain Retell public key before using this page.", "setup");
  } else if (typeof ClientConstructor !== "function") {
    failSetup(isMockMode ? "The local mock client did not load." : "The local Retell SDK did not load.");
  } else {
    startMonitoring();
  }
})();
