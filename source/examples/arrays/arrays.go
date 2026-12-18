// 在 Go 中，_数组_ 是一个具有编号且长度固定的元素序列。

package main

import "fmt"

func main() {

	// 这里我们创建了一个刚好可以存放 5 个 `int` 元素的数组 `a`。
	// 元素的类型和长度都是数组类型的一部分。
	// 数组默认值是零值，对于 `int` 数组来说，元素的零值是 `0`。
	var a [5]int
	fmt.Println("emp:", a)

	// 我们可以使用 `array[index] = value` 语法来设置数组指定位置的值，
	// 或者用 `array[index]` 得到值。
	a[4] = 100
	fmt.Println("set:", a)
	fmt.Println("get:", a[4])

	// 内置函数 `len` 可以返回数组的长度。
	fmt.Println("len:", len(a))

	// 使用这个语法在一行内声明并初始化一个数组。
	b := [5]int{1, 2, 3, 4, 5}
	fmt.Println("dcl:", b)

	// 也可以使用 `...` 让编译器帮你数元素个数。
	b = [...]int{1, 2, 3, 4, 5}
	fmt.Println("dcl:", b)

	// 如果用 `:` 指定下标，中间的元素会被置为零值。
	b = [...]int{100, 3: 400, 500}
	fmt.Println("idx:", b)

	// 数组类型是一维的，但是你可以组合构造多维的数据结构。
	var twoD [2][3]int
	for i := range 2 {
		for j := range 3 {
			twoD[i][j] = i + j
		}
	}
	fmt.Println("2d: ", twoD)

	// 也可以一次性创建并初始化多维数组。
	twoD = [2][3]int{
		{1, 2, 3},
		{1, 2, 3},
	}
	fmt.Println("2d: ", twoD)
}
