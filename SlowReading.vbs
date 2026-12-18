Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

projectDir = fso.GetParentFolderName(WScript.ScriptFullName)
scriptPath = fso.BuildPath(projectDir, "scripts\launch.mjs")

shell.CurrentDirectory = projectDir
shell.Run "node """ & scriptPath & """", 0, False
