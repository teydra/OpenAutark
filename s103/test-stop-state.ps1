# Local-only: the driver's judgement of one `work.state` reply (lib.ps1 Test-StopState). Pure; starts nothing.
# Usage: pwsh -NoProfile -File s103/test-stop-state.ps1
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'lib.ps1')
$cases = [ordered]@{
  'stopped, nothing working (bare)'            = @{ Json = '{"stopped":true,"at":1795000000000,"working":false}'; Want = $true }
  'stopped, nothing working (result wrapper)'  = @{ Json = '{"id":2,"result":{"stopped":true,"working":false}}'; Want = $true }
  'not stopped'                                = @{ Json = '{"stopped":false,"working":false}'; Want = $false }
  'stopped but working'                        = @{ Json = '{"stopped":true,"working":true}'; Want = $false }
  'stopped field missing'                      = @{ Json = '{"working":false}'; Want = $false }
  'working field missing'                      = @{ Json = '{"stopped":true}'; Want = $false }
  'stopped as string'                          = @{ Json = '{"stopped":"true","working":false}'; Want = $false }
  'working as string'                          = @{ Json = '{"stopped":true,"working":"false"}'; Want = $false }
  'stopped as number'                          = @{ Json = '{"stopped":1,"working":false}'; Want = $false }
  'error object'                               = @{ Json = '{"id":2,"error":{"code":-32601,"message":"x"}}'; Want = $false }
  'error beside a valid-looking result'        = @{ Json = '{"error":{"code":1},"result":{"stopped":true,"working":false}}'; Want = $false }
  'null result'                                = @{ Json = '{"id":2,"result":null}'; Want = $false }
  'empty object'                               = @{ Json = '{}'; Want = $false }
  'array'                                      = @{ Json = '[true,false]'; Want = $false }
  'plain string'                               = @{ Json = '"stopped"'; Want = $false }
  'JSON null'                                  = @{ Json = 'null'; Want = $false }
}
foreach ($name in $cases.Keys) {
  $reply = $cases[$name].Json | ConvertFrom-Json
  $got = Test-StopState $reply
  if ($got -isnot [bool] -or $got -ne $cases[$name].Want) { throw "Test-StopState wrong for: $name (got $got)" }
  Write-Host "PASS $name -> $got"
}
if ((Test-StopState $null) -ne $false) { throw 'Test-StopState: $null must be invalid' }
Write-Host 'PASS $null (no reply, e.g. a failed call) -> False'
Write-Host "OK: $($cases.Count + 1) cases"
