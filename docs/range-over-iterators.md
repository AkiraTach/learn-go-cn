# 迭代器遍历

从 1.23 版本开始，Go 添加了对[迭代器](https://go.dev/blog/range-functions)的支持，这让我们可以用 `range` 遍历几乎任何东西！

```go
package main
```

```go
import (
	"fmt"
	"iter"
	"slices"
	"strings"
)
```

再来看[上一个示例](/generics)中的 `List` 类型。在那个示例中，我们有一个 `GetAll` 方法，返回列表中全部元素的切片。有了 Go 迭代器，我们可以做得更好——如下所示。

```go
type List[T any] struct {
	head, tail *element[T]
}
```

```go
type element[T any] struct {
	next *element[T]
	val  T
}
```

```go
func (lst *List[T]) Push(v T) {
	if lst.tail == nil {
		lst.head = &element[T]{val: v}
		lst.tail = lst.head
	} else {
		lst.tail.next = &element[T]{val: v}
		lst.tail = lst.tail.next
	}
}
```

All 返回一个_迭代器_，在 Go 中迭代器就是一个具有[特殊签名](https://pkg.go.dev/iter#Seq)的函数。

```go
func (lst *List[T]) All() iter.Seq[T] {
	return func(yield func(T) bool) {
```

迭代器函数接收另一个函数作为参数，按惯例命名为 `yield`（但名字可以任意取）。它会对我们想遍历的每个元素调用 `yield`，并留意 `yield` 的返回值，以便可能提前终止遍历。

```go
		for e := lst.head; e != nil; e = e.next {
			if !yield(e.val) {
				return
			}
		}
	}
}
```

迭代不需要底层数据结构，甚至不需要是有限的！下面是一个返回斐波那契数列迭代器的函数：只要 `yield` 一直返回 `true`，它就一直运行。

```go
func genFib() iter.Seq[int] {
	return func(yield func(int) bool) {
		a, b := 0, 1
```

```go
		for {
			if !yield(a) {
				return
			}
			a, b = b, a+b
		}
	}
}
```

```go
func main() {
	lst := List[int]{}
	lst.Push(10)
	lst.Push(13)
	lst.Push(23)
```

由于 `List.All` 返回一个迭代器，我们可以在普通的`range` 循环中使用它。

```go
	for e := range lst.All() {
		fmt.Println(e)
	}
```

像 [slices](https://pkg.go.dev/slices) 这样的包提供了许多处理迭代器的实用函数。例如，`Collect` 接收任意迭代器，把它的全部值收集到一个切片中。

```go
	all := slices.Collect(lst.All())
	fmt.Println("all:", all)
```

标准库包现在也提供了迭代器辅助函数。例如，`strings.SplitSeq` 可以遍历字节切片的各个部分，而无需先构建结果切片。

```go
	for part := range strings.SplitSeq("go-by-example", "-") {
		fmt.Printf("part: %s\n", part)
	}
```

```go
	for n := range genFib() {
```

一旦循环遇到 `break` 或提前返回，传给迭代器的`yield` 函数就会返回 `false`。

```go
		if n >= 10 {
			break
		}
		fmt.Println(n)
	}
}
```

## 运行

```sh
$ go run range-over-iterators.go
10
13
23
all: [10 13 23]
part: go
part: by
part: example
0
1
1
2
3
5
8
```
