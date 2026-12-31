# Voice Check mobile

The Expo app follows the desktop workflow in a phone layout. Browse for a
WAV or record a clip. Play it and scrub through it before sending it to the
Flask detector on your computer. You can upload, record, or remove a
reference voice to compare the speaker.

The results show the audio score, flagged coverage, reference comparison,
timeline, mel spectrogram, and window details. Tap a timeline window to
jump to it. Expand **Window details** to see scores, similarity, speaker
checks, and pitch.

Open **Transcript phrasing** to paste, type, or dictate English speech and
see the same phrasing breakdown as on the PC. Dictation fills the transcript
after you stop recording. Analyzing a microphone recording also transcribes
it and checks its phrasing automatically.

## Run on your phone

Use Expo Go for SDK 58. Connect the phone and computer to the same Wi-Fi.
Install the Python dependencies from the project root if needed.

```powershell
py -m pip install -r requirements.txt
cd .\mobile
npm.cmd ci
npm.cmd start -- --clear
```

The command starts Flask and Expo together. Open the QR code in Expo Go and
keep the terminal open while using the app. The phone reaches the detector
through the Expo address. **Detector connection** shows the active address.
To use a separate detector, set `EXPO_PUBLIC_DETECTOR_URL` before starting Expo.

Choose or record a clip of at least 0.6 seconds and tap **Analyze audio**.
Expo Go will ask for microphone access when you tap a recording button.
The app stores the detector address on the phone for the next launch.

[Open an Expo project on a device](https://docs.expo.dev/get-started/start-developing/)

## PC recording and dictation setup

Restart `npm.cmd start` after updating the project to reload Flask and Expo.
Dictation uses the cached English Whisper `base.en` model on the PC. On a new
PC that needs the dependencies and model, run these from the project root.

```powershell
py -m pip install -r requirements.txt
py -c 'from faster_whisper.utils import download_model; download_model("base.en")'
```

## If the QR code fails

On Windows, `npm.cmd start` uses the active Wi-Fi address when one is
available. Stop Expo with **Ctrl+C**, run `npm.cmd start -- --clear`, and
scan the new QR code. Keep that terminal running while using Expo Go.

To check the connection, open the address shown in the terminal in your
phone browser with `http://` and `/status`, for example
`http://192.168.1.20:8081/status`. A response of `packager-status:running`
means the phone can reach Expo. If Expo Go still shows an error, open
**View error log** to see its details.

[Expo connection troubleshooting](https://docs.expo.dev/troubleshooting/development-server-connection/)

## Verify the app

Run the TypeScript checks and export the Android JavaScript bundle from
the mobile folder.

```powershell
npm.cmd run typecheck
npx.cmd expo export --platform android
```

The app uses the desktop analysis, reference, and phrasing endpoints.
It sends microphone audio for local transcription through `/api/transcribe`.
Inference runs on the Flask computer.
