# Universal Converter by VB

Convertisseur multimédia local pour PC et Android.

## Fonctionnalités
- Audio/vidéo via FFmpeg WebAssembly, dont MKV vers MP3 et MP4.
- Découpage audio (bouton ✂) : forme d'onde, coupures déplaçables à la souris, écoute de chaque partie, export MP3/WAV/format d'origine (ZIP si plusieurs parties).
- Conversions texte : TXT, Markdown et HTML entre eux, et vers PDF.
- Images vers PDF.
- PDF vers Markdown/TXT et images PNG.
- Fusion de PDF, extraction de pages en fichiers séparés dans un ZIP et optimisation par réenregistrement.
- Import multiple et traitement local dans le navigateur.

## Confidentialité et limites
Les fichiers sont traités dans le navigateur et ne sont pas téléversés. Les moteurs sont téléchargés à la demande depuis des CDN. PDF vers Markdown extrait le texte natif, sans OCR pour les scans et sans reconstruction fidèle des tableaux. L'optimisation PDF ne garantit pas une réduction de taille. Les gros fichiers dépendent de la mémoire de l'appareil.
