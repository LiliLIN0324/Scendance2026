$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
$out = "C:\Users\13266\.dsh\bot\workspace\Scendance2026\_share_src\vo"
New-Item -ItemType Directory -Force -Path $out | Out-Null
$lines = @(
  "一张效果图，和一场能搭的婚礼，差什么？",
  "差的是：图上看不出，现场摆不下。",
  "先说场地。只有扫过的场地，才能现在就让你走进去。",
  "这块园地，手机拍完，重建成三维。场地自动对齐，二十三米八乘十六米一。",
  "七个分区，三条流线。先摆功能，再摆人。",
  "往西挪两米。它先给提案，你点确认，画布才动。位移两米，零残差。",
  "五百二十九件物料，原位替换，不用等打样。",
  "交付不是一个压缩包，是图册、清单、平面图。",
  "发给客户，一个链接，不用登录。",
  "但三维重建只给观感，不给精确几何。采集不过五十分，就重建不出来。",
  "分享丢件、真实背景，我们正在修。",
  "从一句话，到一张能搭的图。"
)
for ($i = 0; $i -lt $lines.Count; $i++) {
  $n = "{0:D2}" -f ($i + 1)
  $path = Join-Path $out "$n.wav"
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $s.SelectVoice("Microsoft Huihui Desktop")
  $s.Rate = 1
  $s.Volume = 100
  $s.SetOutputToWaveFile($path)
  $s.Speak($lines[$i])
  $s.Dispose()
  Write-Output "$n $path"
}
