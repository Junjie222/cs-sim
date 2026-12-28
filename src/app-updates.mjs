export function initUpdates(api, canRestart) {
  if (!api) return;
  const get = id => document.getElementById(id);
  const notice = get('new-update'), row = get('update-row'), check = get('update-check');
  const dialog = get('update-dialog'), info = get('update-info'), bar = get('update-bar');
  const dismiss = get('update-dismiss'), heading = get('update-heading');
  let version, installing = false;

  async function refresh() {
    check.disabled = true;
    get('update-version').textContent = 'Checking GitHub...';
    const result = await api.check().catch(() => ({ failed: true }));
    check.disabled = false;
    if (!result) return;
    row.hidden = false;
    version = result.version;
    notice.hidden = !version;
    notice.textContent = 'New update ' + (version ?? '');
    notice.title = 'Download and restart cs-sim';
    check.textContent = version ? 'Update and restart' : 'Check for updates';
    const status = result.failed ? 'Could not check for updates' : version ? version + ' available' : 'Up to date';
    get('update-version').textContent = [result.current, status].filter(Boolean).join(' · ');
  }

  function message(text) {
    installing = false;
    bar.hidden = true;
    heading.textContent = 'Update paused';
    info.textContent = text;
    dismiss.disabled = false;
    dismiss.textContent = 'Close';
  }

  async function install() {
    if (!version || installing) return;
    dialog.showModal();
    if (!canRestart()) return message('Return to the lobby and finish saving your take before updating.');
    installing = true;
    bar.hidden = false;
    bar.value = 0;
    heading.textContent = 'Updating cs-sim to ' + version;
    info.textContent = 'Connecting to GitHub. The app will restart automatically.';
    dismiss.textContent = 'Cancel';
    dismiss.disabled = false;
    const result = await api.install().catch(() => 'failed');
    if (result === 'restarting') {
      dismiss.disabled = true;
      info.textContent = 'Restarting cs-sim...';
    } else if (result === 'cancelled') {
      installing = false;
      dialog.close();
    } else if (result === 'busy') {
      message('Wait for map or weapon setup to finish, then try again.');
    } else if (result === 'permission') {
      message('Move cs-sim to a folder you can write to, then try again.');
    } else {
      message('Could not download or verify the update. Your app is unchanged. Try again or download the latest release from GitHub.');
    }
  }

  function cancel() {
    if (!installing) return dialog.close();
    dismiss.disabled = true;
    info.textContent = 'Cancelling...';
    api.cancel();
  }
  dialog.oncancel = event => { event.preventDefault(); cancel(); };
  dialog.onkeydown = event => event.stopPropagation();
  dismiss.onclick = cancel;
  notice.onclick = install;
  check.onclick = () => {
    if (!version) return void refresh();
    get('lobby-settings').close();
    void install();
  };
  api.onProgress(percent => {
    if (!installing || dismiss.disabled) return;
    bar.value = percent;
    info.textContent = percent === 100 ? 'Verifying download...' : 'Downloading ' + percent + '%. The app will restart automatically.';
  });
  void refresh();
}
