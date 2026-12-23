// Opens a tab of the editor's settings with all its folds, for the smoke runs. The old names of the pages (shots, actors, effects, world,
// viewmodel) still work. Returns code to evaluate in the page.
import { placeOf } from '../../src/editor-rooms.mjs';

export function openPage(id) {
  const { room } = placeOf(id);
  return `(() => {
    const exporting = document.querySelector('.inspector').classList.contains('is-export');
    if (${room === 'export'}) { if (!exporting) document.getElementById('ed-export').click(); }
    else { if (exporting) document.getElementById('ed-export-back').click(); document.getElementById('ed-tab-${room}').click(); }
    for (const fold of document.querySelectorAll('.ed-page[data-page="${room}"] details.ed-fold')) fold.open = true;
    return true;
  })()`;
}
