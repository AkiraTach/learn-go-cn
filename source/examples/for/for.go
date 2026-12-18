// `for` 是 Go 中唯一的循环结构。这里会展示 `for` 循环的一些基本使用方式。

package main

import "fmt"

func main() {

	// 最基础的方式，单个循环条件。
	i := 1
	for i <= 3 {
		fmt.Println(i)
		i = i + 1
	}

	// 经典的初始/条件/后续 `for` 循环。
	for j := 0; j < 3; j++ {
		fmt.Println(j)
	}

	// 另一种实现基本的“做 N 次”迭代的方式是
	// 对整数使用 `range`。
	for i := range 3 {
		fmt.Println("range", i)
	}

	// 不带条件的 `for` 循环将一直重复执行，
	// 直到在循环体内使用了 `break` 或者 `return` 跳出循环。
	for {
		fmt.Println("loop")
		break
	}

	// 你也可以使用 `continue` 直接进入下一次循环。
	for n := range 6 {
		if n%2 == 0 {
			continue
		}
		fmt.Println(n)
	}
}
