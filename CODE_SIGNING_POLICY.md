# DeskIsle · Windows 发行文件校验

当前[发布工作流](.github/workflows/release.yml)没有配置 Windows 数字签名服务。工作流为发行文件生成 `SHA256SUMS.txt` 和 `latest.json`。

从同一个版本的 Releases 页面下载所需文件及 `SHA256SUMS.txt`，在下载目录打开 PowerShell。以下命令以 ZIP 版为例。

```powershell
Get-FileHash -Algorithm SHA256 -Path .\DeskIsle-*-win-x64.zip
Get-Content .\SHA256SUMS.txt
```

找到相同文件名并核对 SHA-256 值。若不一致，请停止使用该文件。校验值用于比对文件内容，不能单独证明发布者身份。请确认下载来源和仓库地址。
