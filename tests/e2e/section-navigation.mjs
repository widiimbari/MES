export function sections(page,module) {
  return page.getByRole("navigation",{name:"Bagian "+module,exact:true});
}

export async function showPages(page,module,section) {
  const toggle=sections(page,module).getByRole("button",{name:section,exact:true});
  if(await toggle.getAttribute("aria-expanded")!=="true")await toggle.click();
  return sections(page,module).getByRole("list",{name:"Halaman "+section,exact:true});
}

export async function openSectionPage(page,module,section,label) {
  const rail=sections(page,module);
  await rail.waitFor();
  if(await rail.getByRole("button",{name:section,exact:true}).count()){
    const pages=await showPages(page,module,section);
    await pages.getByRole("link",{name:label,exact:true}).click();
  }else{
    await rail.getByRole("link",{name:section,exact:true}).click();
  }
}
