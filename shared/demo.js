/*
 * Iris — morceau de démonstration (paroles originales, écrites pour Iris).
 * Sert à l'aperçu du site et au mode « Voir un aperçu » de l'app.
 */
(function (root) {
  'use strict';

  const LRC = [
    '[00:00.00]',
    '[00:02.60]La ville s’allume au bout de ma rue',
    '[00:06.40]Un néon pâle me parle tout bas',
    '[00:10.30]J’ai laissé mes doutes dans le dernier métro',
    '[00:14.50]Et mes pas retrouvent le rythme de toi',
    '[00:19.20]',
    '[00:23.80]On court après la lumière',
    '[00:27.00]Comme des enfants sur la plage',
    '[00:30.50]Rien ne pèse, rien ne tombe',
    '[00:34.10]Quand le ciel prend ton visage',
    '[00:38.60]',
    '[00:41.20]Chante-moi les couleurs de demain',
    '[00:45.00]Indigo, brume et lumière pâle',
    '[00:48.80]Laisse la nuit nous porter plus loin',
    '[00:52.90]On a tout le temps, on a tout l’été',
    '[00:57.50]',
    '[01:00.50]Et si la musique s’arrête',
    '[01:04.20]Je garderai ta voix dans mes mains',
    '[01:08.60]',
  ].join('\n');

  root.IrisDemo = {
    track: { title: 'Lueur', artist: 'Démo Iris', album: '', duration: 72 },
    lrc: LRC,
  };
})(typeof self !== 'undefined' ? self : globalThis);
