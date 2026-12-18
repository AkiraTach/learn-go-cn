# 随机数

Go 的 `math/rand/v2` 包提供了[伪随机数](https://en.wikipedia.org/wiki/Pseudorandom_number_generator)生成器。

```go
package main
```

```go
import (
	"fmt"
	"math/rand/v2"
)
```

```go
func main() {
```

例如，`rand.IntN` 返回一个随机的整数 n，且 `0 <= n < 100`。

```go
	fmt.Print(rand.IntN(100), ",")
	fmt.Print(rand.IntN(100))
	fmt.Println()
```

`rand.Float64` 返回一个64位浮点数 `f`，且 `0.0 <= f < 1.0`。

```go
	fmt.Println(rand.Float64())
```

这个技巧可以用来生成其他范围的随机浮点数，例如，`5.0 <= f < 10.0`

```go
	fmt.Print((rand.Float64()*5)+5, ",")
	fmt.Print((rand.Float64() * 5) + 5)
	fmt.Println()
```

如果你想使用一个已知的种子，可以创建一个新的`rand.Source` 并把它传给 `New` 构造函数。`NewPCG` 创建一个新的[PCG](https://en.wikipedia.org/wiki/Permuted_congruential_generator)源，它需要一个由两个 `uint64` 数字组成的种子。

```go
	s2 := rand.NewPCG(42, 1024)
	r2 := rand.New(s2)
	fmt.Print(r2.IntN(100), ",")
	fmt.Print(r2.IntN(100))
	fmt.Println()
```

```go
	s3 := rand.NewPCG(42, 1024)
	r3 := rand.New(s3)
	fmt.Print(r3.IntN(100), ",")
	fmt.Print(r3.IntN(100))
	fmt.Println()
}
```

## 运行

你运行这个示例时，生成的某些数字可能会有所不同。

```sh
$ go run random-numbers.go
68,56
0.8090228139659177
5.840125017402497,6.937056298890035
94,49
94,49
```

有关 Go 提供的其他随机数的信息，请参阅 [`math/rand/v2`](https://pkg.go.dev/math/rand/v2) 包文档。
