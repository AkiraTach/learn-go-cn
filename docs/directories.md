# 目录

对于操作文件系统中的 *目录* ，Go 提供了几个非常有用的函数。

```go
package main
```

```go
import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
)
```

```go
func check(e error) {
	if e != nil {
		panic(e)
	}
}
```

```go
func main() {
```

在当前工作目录下，创建一个子目录。

```go
	err := os.Mkdir("subdir", 0755)
	check(err)
```

创建这个临时目录后，一个好习惯是：使用 `defer` 删除这个目录。`os.RemoveAll` 会删除整个目录（类似于 `rm -rf`）。

```go
	defer os.RemoveAll("subdir")
```

一个用于创建临时文件的帮助函数。

```go
	createEmptyFile := func(name string) {
		d := []byte("")
		check(os.WriteFile(name, d, 0644))
	}
```

```go
	createEmptyFile("subdir/file1")
```

我们还可以创建一个有层级的目录，使用 `MkdirAll` 函数，并包含其父目录。这个类似于命令 `mkdir -p`。

```go
	err = os.MkdirAll("subdir/parent/child", 0755)
	check(err)
```

```go
	createEmptyFile("subdir/parent/file2")
	createEmptyFile("subdir/parent/file3")
	createEmptyFile("subdir/parent/child/file4")
```

`ReadDir` 列出目录的内容，返回一个 `os.DirEntry` 类型的切片对象。

```go
	c, err := os.ReadDir("subdir/parent")
	check(err)
```

```go
	fmt.Println("Listing subdir/parent")
	for _, entry := range c {
		fmt.Println(" ", entry.Name(), entry.IsDir())
	}
```

`Chdir` 可以修改当前工作目录，类似于 `cd`。

```go
	err = os.Chdir("subdir/parent/child")
	check(err)
```

当我们列出 *当前* 目录，就可以看到 `subdir/parent/child` 的内容了。

```go
	c, err = os.ReadDir(".")
	check(err)
```

```go
	fmt.Println("Listing subdir/parent/child")
	for _, entry := range c {
		fmt.Println(" ", entry.Name(), entry.IsDir())
	}
```

`cd` 回到最开始的地方。

```go
	err = os.Chdir("../../..")
	check(err)
```

当然，我们也可以*递归地*遍历一个目录及其所有子目录。`WalkDir` 接受一个回调函数，用于处理访问到的每个文件或目录。

```go
	fmt.Println("Visiting subdir")
	err = filepath.WalkDir("subdir", visit)
	check(err)
}
```

`filepath.Walk` 遍历访问到每一个目录和文件后，都会调用 `visit`。

```go
func visit(path string, d fs.DirEntry, err error) error {
	if err != nil {
		return err
	}
	fmt.Println(" ", path, d.IsDir())
	return nil
}
```

## 运行

```sh
$ go run directories.go
Listing subdir/parent
  child true
  file2 false
  file3 false
Listing subdir/parent/child
  file4 false
Visiting subdir
  subdir true
  subdir/file1 false
  subdir/parent true
  subdir/parent/child true
  subdir/parent/child/file4 false
  subdir/parent/file2 false
  subdir/parent/file3 false
```
