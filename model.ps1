$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$revision='761b726dd34fb83930e26aab4e9ac3899aa1fa78'
$dir='data/models/Xenova/multilingual-e5-small'
New-Item -ItemType Directory -Force "$dir/onnx" | Out-Null
$files=@{
 'config.json'='CB99455288675345E1A4F411438D5D0ADBBA5FBD3A67EA4FB03C015433B996C1'
 'tokenizer_config.json'='A1D6BC8734A6F635DC158508BEF000F8E2E5A759C7D92F984B2C86E5FF53425B'
 'tokenizer.json'='0B44A9D7B51C3C62626640CDA0E2C2F70FDACDC25BBBD68038369D14EBDF4C39'
 'onnx/model_quantized.onnx'='F80102D3F2A1229F387D3C81909990D8945513E347B0EAB049F7DE3C6F98C193'
}
foreach($file in $files.Keys){
 $path="$dir/$file"
 if((Test-Path $path) -and (Get-FileHash $path).Hash -eq $files[$file]){continue}
 curl.exe -fsSL --retry 2 "https://huggingface.co/Xenova/multilingual-e5-small/resolve/$revision/$file" -o "$path.part"
 if($LASTEXITCODE -ne 0 -or (Get-FileHash "$path.part").Hash -ne $files[$file]){throw "Invalid model file $file"}
 Move-Item -LiteralPath "$path.part" -Destination $path -Force
}
Write-Output "E5 files verified"
$revision='1427fd652930e4ba29e8149678df786c240d8825'
$dir='data/models/rerank'
New-Item -ItemType Directory -Force "$dir/onnx" | Out-Null
$files=@{
 'config.json'='CC2CFE51AA3FD759D21D21ACF5DFD6994AA67A3C9210636D22E143699D336C77'
 'tokenizer.json'='62C24CDC13D4C9952D63718D6C9FA4C287974249E16B7ADE6D5A85E7BBB75626'
 'tokenizer_config.json'='E7FBFBFA6347B4E414C1CEE50D142E2C2F9A895DAD68B068AE83A8B564C3837E'
 'onnx/model_quint8_avx2.onnx'='6C2513767FB63D008A4377BEF7A7A3555433D9436342BB53E35A3A72FFC52D4B'
}
foreach($file in $files.Keys){
 $path="$dir/"+$file.Replace('_quint8_avx2','_quantized')
 if((Test-Path $path) -and (Get-FileHash $path).Hash -eq $files[$file]){continue}
 curl.exe -fsSL --retry 2 "https://huggingface.co/cross-encoder/mmarco-mMiniLMv2-L12-H384-v1/resolve/$revision/$file" -o "$path.part"
 if($LASTEXITCODE -ne 0 -or (Get-FileHash "$path.part").Hash -ne $files[$file]){throw "Invalid model file $file"}
 Move-Item -LiteralPath "$path.part" -Destination $path -Force
}
Write-Output "Reranker files verified"
