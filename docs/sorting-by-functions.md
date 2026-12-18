# 使用函数自定义排序

有时候，我们可能想根据自然顺序以外的方式来对集合进行排序。例如，假设我们要按字符串的长度而不是按字母顺序对它们进行排序。这儿有一个在 Go 中自定义排序的示例。

```go
package main
```

```go
import (
	"cmp"
	"fmt"
	"slices"
)
```

```go
func main() {
	fruits := []string{"peach", "banana", "kiwi"}
```

我们为字符串长度实现一个比较函数。`cmp.Compare` 在这里很有帮助。

```go
	lenCmp := func(a, b string) int {
		return cmp.Compare(len(a), len(b))
	}
```

现在我们可以用这个自定义比较函数调用 `slices.SortFunc`，按名称长度对 `fruits` 排序。

```go
	slices.SortFunc(fruits, lenCmp)
	fmt.Println(fruits)
```

我们可以用同样的技巧来排序非内建类型的 slice。

```go
	type Person struct {
		name string
		age  int
	}
```

```go
	people := []Person{
		{name: "Jax", age: 37},
		{name: "TJ", age: 25},
		{name: "Alex", age: 72},
	}
```

使用 `slices.SortFunc` 按年龄对 `people` 排序。

注意：如果 `Person` 结构体很大，你可能希望 slice 中存放 `*Person`，并相应调整排序函数。如果不确定，就做[基准测试](/testing-and-benchmarking)！

```go
	slices.SortFunc(people,
		func(a, b Person) int {
			return cmp.Compare(a.age, b.age)
		})
	fmt.Println(people)
}
```

## 运行

```sh
$ go run sorting-by-functions.go 
[kiwi peach banana]
[{TJ 25} {Jax 37} {Alex 72}]
```
