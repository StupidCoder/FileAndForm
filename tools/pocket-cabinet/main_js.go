//go:build js && wasm

package main

import (
	"fmt"
	"syscall/js"

	"fileandform.app/pocket-cabinet/jak"
	"fileandform.app/pocket-cabinet/mario64ds"
)

// The worker supplies an async reader for individual cartridge archives.
// Running the conversion in a goroutine lets the worker resolve those reads
// between calls into WebAssembly.
func main() {
	extract := js.FuncOf(func(_ js.Value, args []js.Value) any {
		id, read, complete := args[0].String(), args[1], args[2]
		go func() {
			defer func() {
				if problem := recover(); problem != nil {
					complete.Invoke(fmt.Sprintf("Invalid artwork data: %v", problem), js.Null())
				}
			}()
			converter := exportCharacter
			switch {
			case jak.Supports(id):
				converter = jak.Export
			case mario64ds.Supports(id):
				converter = mario64ds.Export
			}
			data, err := converter(func(name string) ([]byte, error) {
				return readJSArchive(read, name)
			}, id)
			if err != nil {
				complete.Invoke(err.Error(), js.Null())
				return
			}
			bytes := js.Global().Get("Uint8Array").New(len(data))
			js.CopyBytesToJS(bytes, data)
			complete.Invoke(js.Null(), bytes)
		}()
		return nil
	})
	js.Global().Set("extractCabinetCharacter", extract)
	select {}
}

type archiveResult struct {
	bytes js.Value
	err   error
}

func readJSArchive(read js.Value, name string) ([]byte, error) {
	result := make(chan archiveResult, 1)
	resolve := js.FuncOf(func(_ js.Value, args []js.Value) any {
		result <- archiveResult{bytes: args[0]}
		return nil
	})
	defer resolve.Release()
	reject := js.FuncOf(func(_ js.Value, args []js.Value) any {
		result <- archiveResult{err: fmt.Errorf("%s: %s", name, args[0].String())}
		return nil
	})
	defer reject.Release()
	read.Invoke(name).Call("then", resolve, reject)
	response := <-result
	if response.err != nil {
		return nil, response.err
	}
	bytes := make([]byte, response.bytes.Length())
	js.CopyBytesToGo(bytes, response.bytes)
	return bytes, nil
}
