// Browser events are advisory. Deadlines, session ownership and grading live in Postgres.
window.ExamMonitor = (() => {
  async function fullscreen() {
    if (document.fullscreenElement) return true;
    if (!document.fullscreenEnabled || !document.documentElement.requestFullscreen) return false;
    await document.documentElement.requestFullscreen();
    if (!document.fullscreenElement) throw new Error('Fullscreen was declined');
    return true;
  }

  function watch(report, warn, restore) {
    const controller = new AbortController();
    const listen = (target, name, fn) => target.addEventListener(name, fn, {signal:controller.signal});
    let blurred, away = false, fullscreenActive = !!document.fullscreenElement;
    function flag(kind, message) {
      report(kind);
      warn(message, kind === 'fullscreen_exit');
    }
    function leave(kind) {
      if (away) return;
      away = true;
      flag(kind, 'The exam lost focus. Keep this tab active.');
    }
    function returning() {
      if (!document.hidden && document.hasFocus()) away = false;
    }
    listen(document, 'visibilitychange', () => {
      clearTimeout(blurred);
      if (document.hidden) leave('hidden');
      else returning();
    });
    listen(window, 'blur', () => {
      clearTimeout(blurred);
      blurred = setTimeout(() => { if (!document.hasFocus()) leave('blur'); }, 500);
    });
    listen(window, 'focus', () => { clearTimeout(blurred); returning(); });
    listen(document, 'fullscreenchange', () => {
      if (document.fullscreenElement) {
        fullscreenActive = true;
        restore();
      } else if (fullscreenActive) {
        fullscreenActive = false;
        flag('fullscreen_exit', 'Return to fullscreen to continue. Your timer is still running.');
      }
    });
    for (const name of ['copy','cut','paste','contextmenu','dragstart']) {
      listen(document, name, event => {
        event.preventDefault();
        flag(name === 'contextmenu' ? 'context_menu' : 'clipboard', 'Copying, pasting and context menus are disabled during the exam.');
      });
    }
    listen(document, 'keydown', event => {
      if ((event.ctrlKey || event.metaKey) && ['p','s'].includes(event.key.toLowerCase())) {
        event.preventDefault();
        if (!event.repeat) flag('print', 'Printing and saving are disabled during the exam.');
      }
    });
    listen(window, 'beforeprint', () => flag('print', 'Printing is disabled during the exam.'));
    listen(window, 'offline', () => flag('offline', 'Connection lost. Reconnect before the deadline to save changes.'));
    listen(window, 'online', () => report('heartbeat'));
    listen(window, 'pagehide', () => report('page_exit'));
    listen(window, 'pageshow', () => report('heartbeat'));
    return () => {
      clearTimeout(blurred);
      controller.abort();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }
  return { fullscreen, watch };
})();
