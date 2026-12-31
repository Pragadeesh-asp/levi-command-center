$ErrorActionPreference='Stop'
$root=if($env:ANDROID_HOME){$env:ANDROID_HOME}else{"$env:LOCALAPPDATA\Android\Sdk"}
$bt="$root\build-tools\36.0.0"
$platform="$root\platforms\android-35\android.jar"
$dest=Join-Path $PSScriptRoot '..\..\dist-remote'
$work=Join-Path $env:TEMP ("levi-phone-"+[guid]::NewGuid())
New-Item -ItemType Directory -Force $work,$dest|Out-Null
Push-Location $work
try{
    & "$env:JAVA_HOME\bin\javac.exe" -encoding UTF-8 --release 8 -classpath $platform -d . "$PSScriptRoot\MainActivity.java"
    if($LASTEXITCODE){throw 'Java compilation failed'}
    $classes=Get-ChildItem -Recurse -Filter '*.class'
    & "$bt\d8.bat" --lib $platform --min-api 26 --output . @($classes.FullName)
    if($LASTEXITCODE){throw 'DEX compilation failed'}
    & "$bt\aapt2.exe" compile --dir "$PSScriptRoot\res" -o local.zip
    & "$bt\aapt2.exe" link local.zip -o app.apk -I $platform --manifest "$PSScriptRoot\AndroidManifest.xml"
    if($LASTEXITCODE){throw 'Manifest build failed'}
    & "$env:JAVA_HOME\bin\jar.exe" uf app.apk classes.dex
    & "$bt\zipalign.exe" 4 app.apk aligned.apk
    & "$bt\apksigner.bat" sign --ks "$env:USERPROFILE\.android\debug.keystore" --ks-pass pass:android --out "$dest\LEVI-Tasks-local.apk" aligned.apk
    if($LASTEXITCODE){throw 'Local APK signing failed'}
    & "$bt\apksigner.bat" verify "$dest\LEVI-Tasks-local.apk"
    if($LASTEXITCODE){throw 'Local APK verification failed'}
}finally{Pop-Location}
