# Generate a deterministic-length speech fixture locally, without recording user audio.
param([Parameter(Mandatory)][string]$OutputFile, [ValidateSet('en-US','ja-JP')][string]$Language = 'en-US')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$voice=New-Object System.Speech.Synthesis.SpeechSynthesizer
$stream=New-Object System.IO.MemoryStream
try {
    $voice.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::NotSet,[System.Speech.Synthesis.VoiceAge]::NotSet,0,[cultureinfo]$Language)
    $format=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
    $voice.SetOutputToAudioStream($stream,$format)
    if ($Language -eq 'ja-JP') {
      $voice.Speak('次の電車は、朝九時に駅を出ます。お昼ご飯のあとで、図書館で会いましょう。地図と水を持ってきてください。')
    } else { $voice.Speak('The train leaves the station at nine in the morning. We can meet at the library after lunch. Please bring a map and a bottle of water.') }
    $voice.SetOutputToNull()
    $data=$stream.ToArray()
    if($data.Length -lt 96000){throw 'Speech fixture too short'}
    [array]::Resize([ref]$data,384000)
    [IO.File]::WriteAllBytes($OutputFile,$data)
} finally { $voice.Dispose(); $stream.Dispose() }
