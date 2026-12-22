/** Zones live in the window only: closing it loses them, so the user confirms first */

import type { MessageBoxSyncOptions } from 'electron';

const QUESTION: MessageBoxSyncOptions = {
  type: 'warning',
  title: 'Fermer Carto',
  message: 'Fermer et perdre les zones dessinées ?',
  detail: 'Les zones et leurs recolorations ne sont pas enregistrées. Pour rouvrir les zones plus tard, exportez-les d\'abord en KML (Fichier › Exporter).',
  buttons: ['Fermer', 'Annuler'],
  defaultId: 1,
  cancelId: 1,
};

/** Whether the window may close; `ask` shows the question and gives the button chosen */
export function confirmLosingZones(hasZones: boolean, ask: (question: MessageBoxSyncOptions) => number): boolean {
  return !hasZones || ask(QUESTION) === 0;
}
