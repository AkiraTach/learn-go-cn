# If/Else 分支

`if` 和 `else` 分支结构在 Go 中非常直接。

```go
package main
```

```go
import "fmt"
```

```go
func main() {
```

这里是一个基本的例子。

```go
	if 7%2 == 0 {
		fmt.Println("7 is even")
	} else {
		fmt.Println("7 is odd")
	}
```

你可以不要 `else` 只用 `if` 语句。

```go
	if 8%4 == 0 {
		fmt.Println("8 is divisible by 4")
	}
```

逻辑运算符 `&&` 和 `||` 在条件判断中经常很有用。

```go
	if 8%2 == 0 || 7%2 == 0 {
		fmt.Println("either 8 or 7 are even")
	}
```

在条件语句之前可以有一个声明语句；在这里声明的变量可以在这个语句所有的条件分支中使用。

```go
	if num := 9; num < 0 {
		fmt.Println(num, "is negative")
	} else if num < 10 {
		fmt.Println(num, "has 1 digit")
	} else {
		fmt.Println(num, "has multiple digits")
	}
}
```

注意，在 Go 中，条件语句的圆括号不是必需的，但是花括号是必需的。

## 运行

```sh
$ go run if-else.go
7 is odd
8 is divisible by 4
either 8 or 7 are even
9 has 1 digit
```

Go 没有[三目运算符](http://en.wikipedia.org/wiki/%3F:)，即使是基本的条件判断，依然需要使用完整的 `if` 语句。
