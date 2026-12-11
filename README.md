# Universal Converter by VB

Convertisseur multimédia local, installable sur PC et Android.

## Objectif
- Vidéo et audio : conversions via FFmpeg WebAssembly.
- Images : conversion via les API Canvas du navigateur.
- Documents : extension progressive, hors PDF (PDF24 est utilisé pour cette fonction).
- Traitement local : les fichiers utilisateur ne sont pas envoyés à un serveur.
- PWA : installation et cache de l'interface.

## Démarrage
Publier le contenu du dépôt avec GitHub Pages (branche `main`, dossier `/ (root)`), puis ouvrir l'URL HTTPS.

## État de la version 0.1.0
- Interface responsive et import multiple.
- Conversion d'images vers JPG, PNG, WebP et AVIF selon le navigateur.
- Conversion vidéo/audio via FFmpeg.wasm, chargé à la première utilisation.
- File d'attente et téléchargement des résultats.
- PDF volontairement exclu.
- Les documents bureautiques ne sont pas encore convertibles dans cette première version.

## Confidentialité et limites
Les fichiers sont lus et traités dans le navigateur. FFmpeg WebAssembly et ses fichiers moteur sont téléchargés depuis jsDelivr lors de la première conversion audio/vidéo. Les fichiers ne sont pas téléversés. Pour les gros fichiers, les performances dépendent de la mémoire et de la puissance de l'appareil. La conversion nécessite que le navigateur prenne en charge les codecs de sortie demandés.

## Développement
Aucune étape de compilation n'est nécessaire pour l'interface. Les dépendances FFmpeg sont importées à la demande depuis un CDN.
