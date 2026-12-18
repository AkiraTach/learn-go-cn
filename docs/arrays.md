# 数组

在 Go 中，_数组_ 是一个具有编号且长度固定的元素序列。

```go
package main
```

```go
import "fmt"
```

```go
func main() {
```

这里我们创建了一个刚好可以存放 5 个 `int` 元素的数组 `a`。元素的类型和长度都是数组类型的一部分。数组默认值是零值，对于 `int` 数组来说，元素的零值是 `0`。

```go
	var a [5]int
	fmt.Println("emp:", a)
```

我们可以使用 `array[index] = value` 语法来设置数组指定位置的值，或者用 `array[index]` 得到值。

```go
	a[4] = 100
	fmt.Println("set:", a)
	fmt.Println("get:", a[4])
```

内置函数 `len` 可以返回数组的长度。

```go
	fmt.Println("len:", len(a))
```

使用这个语法在一行内声明并初始化一个数组。

```go
	b := [5]int{1, 2, 3, 4, 5}
	fmt.Println("dcl:", b)
```

也可以使用 `...` 让编译器帮你数元素个数。

```go
	b = [...]int{1, 2, 3, 4, 5}
	fmt.Println("dcl:", b)
```

如果用 `:` 指定下标，中间的元素会被置为零值。

```go
	b = [...]int{100, 3: 400, 500}
	fmt.Println("idx:", b)
```

数组类型是一维的，但是你可以组合构造多维的数据结构。

```go
	var twoD [2][3]int
	for i := range 2 {
		for j := range 3 {
			twoD[i][j] = i + j
		}
	}
	fmt.Println("2d: ", twoD)
```

也可以一次性创建并初始化多维数组。

```go
	twoD = [2][3]int{
		{1, 2, 3},
		{1, 2, 3},
	}
	fmt.Println("2d: ", twoD)
}
```

## 运行

注意，使用 `fmt.Println` 打印数组时，会按照 `[v1 v2 v3 ...]` 的格式打印。

```sh
$ go run arrays.go
emp: [0 0 0 0 0]
set: [0 0 0 0 100]
get: 100
len: 5
dcl: [1 2 3 4 5]
dcl: [1 2 3 4 5]
idx: [100 0 0 400 500]
2d:  [[0 1 2] [1 2 3]]
2d:  [[1 2 3] [1 2 3]]
```
