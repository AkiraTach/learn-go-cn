// 从1.18版本开始，Go添加了对泛型的支持，也即类型参数。

package main

import "fmt"

// 作为泛型函数的示例，`SlicesIndex` 接受任意 `comparable` 类型的
// slice 和一个该类型的元素，返回 v 在 s 中第一次出现的下标，
// 如果不存在则返回 -1。`comparable` 约束意味着我们可以用
// `==` 和 `!=` 操作符比较这个类型的值。关于这个类型签名的
// 更详细解释，见[这篇博客文章](https://go.dev/blog/deconstructing-type-parameters)。
// 注意，这个函数在标准库中已有对应实现：
// [slices.Index](https://pkg.go.dev/slices#Index)。
func SlicesIndex[S ~[]E, E comparable](s S, v E) int {
	for i := range s {
		if v == s[i] {
			return i
		}
	}
	return -1
}

// 作为泛型类型的示例， `List` 是一个
// 具有任意类型值的单链表。
type List[T any] struct {
	head, tail *element[T]
}

type element[T any] struct {
	next *element[T]
	val  T
}

// 我们可以像在常规类型上一样定义泛型类型的方法
// 但我们必须保留类型参数。
// 这个类型是 `List[T]`，而不是 `List`
func (lst *List[T]) Push(v T) {
	if lst.tail == nil {
		lst.head = &element[T]{val: v}
		lst.tail = lst.head
	} else {
		lst.tail.next = &element[T]{val: v}
		lst.tail = lst.tail.next
	}
}

// `AllElements` 以 slice 的形式返回 List 的所有元素。
// 在下一个示例中，我们会看到一种更符合 Go 习惯的
// 遍历自定义类型所有元素的方法。
func (lst *List[T]) AllElements() []T {
	var elems []T
	for e := lst.head; e != nil; e = e.next {
		elems = append(elems, e.val)
	}
	return elems
}

func main() {
	var s = []string{"foo", "bar", "zoo"}

	// 当调用泛型函数的时候，我们经常可以使用类型推断。
	// 注意，当调用 `SlicesIndex` 的时候，
	// 我们不需要为 `S` 和 `E` 指定类型 - 编译器会进行自动推断。
	fmt.Println("index of zoo:", SlicesIndex(s, "zoo"))

	// ... 虽然我们也可以明确指定这些类型。
	_ = SlicesIndex[[]string, string](s, "zoo")

	lst := List[int]{}
	lst.Push(10)
	lst.Push(13)
	lst.Push(23)
	fmt.Println("list:", lst.AllElements())
}
