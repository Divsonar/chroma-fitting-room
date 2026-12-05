param([Parameter(Mandatory=$true)][string]$Directory)
# Synthesized wearer input for the browser test only. All stylist speech comes from Gemini Live.
$ErrorActionPreference='Stop'
$target = New-Item -ItemType Directory -Path $Directory -Force
Add-Type -AssemblyName System.Speech
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $utterances = [ordered]@{
        team = "I'm going to a formal dinner. Ask Hue and Form to assemble a virtual outfit together. Please apply their recommendations."
        glasses = "Muse, put the silver panto glasses from the wardrobe on my face now."
        casual = "Actually, I'm dressing for a casual outdoor cafe. Put the sand chore jacket on me now."
        alternative = "Replace my glasses with the cobalt acetate frames, please."
        explain = "Why does this combination work for a casual cafe? Explain the colors and the fabrics."
        interrupt = "Wait. Which glasses am I wearing in the virtual preview now?"
        recall = "Which virtual items are currently on my mirror, and what occasion did we discuss?"
    }
    foreach ($entry in $utterances.GetEnumerator()) {
        $voice.SetOutputToWaveFile((Join-Path $target.FullName ($entry.Key+'.wav')))
        $voice.Speak($entry.Value)
        $voice.SetOutputToNull()
    }
} finally { $voice.Dispose() }
