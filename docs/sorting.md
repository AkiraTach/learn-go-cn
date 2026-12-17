# 排序

Go 的 `sort` 包实现了内建及用户自定义数据类型的排序功能。我们先来看看内建数据类型的排序。

```go
package main
```

```go
import (
	"fmt"
	"sort"
)
```

```go
func main() {
```

排序方法是针对内置数据类型的；这是一个字符串排序的例子。注意，它是原地排序的，所以他会直接改变给定的切片，而不是返回一个新切片。

```go
	strs := []string{"c", "a", "b"}
	sort.Strings(strs)
	fmt.Println("Strings:", strs)
```

一个 `int` 排序的例子。

```go
	ints := []int{7, 2, 4}
	sort.Ints(ints)
	fmt.Println("Ints:   ", ints)
```

我们也可以使用 `sort` 来检查一个切片是否为有序的。

```go
	s := sort.IntsAreSorted(ints)
	fmt.Println("Sorted: ", s)
}
```

## 运行

运行程序，打印排序好的字符串和整型切片，以及数组是否有序的检查结果：`true`。

```sh
$ go run sorting.go
Strings: [a b c]
Ints:    [2 4 7]
Sorted:  true
```
