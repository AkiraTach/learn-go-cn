# 结构体

Go 的_结构体(struct)_ 是带类型的字段(fields)集合。这在组织数据时非常有用。

```go
package main
```

```go
import "fmt"
```

这里的 `person` 结构体包含了 `name` 和 `age` 两个字段。

```go
type person struct {
	name string
	age  int
}
```

`newPerson` 使用给定的名字构造一个新的 person 结构体.

```go
func newPerson(name string) *person {
```

Go 是垃圾回收的语言；你可以安全地返回指向局部变量的指针——只有当没有活跃引用指向它时，它才会被垃圾回收器清理。

```go
	p := person{name: name}
	p.age = 42
	return &p
}
```

```go
func main() {
```

使用这个语法创建新的结构体元素。

```go
	fmt.Println(person{"Bob", 20})
```

你可以在初始化一个结构体元素时指定字段名字。

```go
	fmt.Println(person{name: "Alice", age: 30})
```

省略的字段将被初始化为零值。

```go
	fmt.Println(person{name: "Fred"})
```

`&` 前缀生成一个结构体指针。

```go
	fmt.Println(&person{name: "Ann", age: 40})
```

在构造函数中封装创建新的结构实例是一种习惯用法

```go
	fmt.Println(newPerson("Jon"))
```

使用`.`来访问结构体字段。

```go
	s := person{name: "Sean", age: 50}
	fmt.Println(s.name)
```

结构体是可变(mutable)的。

```go
	s.age = 51
	fmt.Println(s)
```

对结构体指针也可以使用点号——指针会被自动解引用。

```go
	sp := &s
	sp.age = 52
	fmt.Println(sp.age)
```

结构体是可变(mutable)的。

```go
	dog := struct {
		name   string
		isGood bool
	}{
		"Rex",
		true,
	}
	fmt.Println(dog)
}
```

## 运行

```sh
{Bob 20}
{Alice 30}
{Fred 0}
&{Ann 40}
&{Jon 42}
Sean
{Sean 51}
52
{Rex true}
```
